"""Writer-side REQ-0327 API for trusted gateway/HTTP/MCP/background dispatchers."""
import secrets
from contextlib import contextmanager
from pathlib import Path
import restore_guard as guard
from write_fence import ROUTES, request

FENCE = Path('/var/lib/lucy-daily/fence')


class Writer:
    """Bind the route on construction, never from the request payload.

    begin() must precede dispatch and the caller must correlate the admission
    ticket with the transaction in its own durable log. An exception, response
    or cancellation is never itself proof of commit or abort.
    """
    def __init__(self, route, root=FENCE):
        guard.check(route in ROUTES, 'writer-route')
        self.route = route
        self.root = root

    def begin(self):
        ticket = request(self.root, self.route, dict(op='begin'))['ticket']
        guard.check(ticket is not None, 'writes-fenced')
        return ticket

    def terminal(self, ticket, state):
        guard.check(state in ('committed', 'aborted') and guard.valid_hash(ticket),
                    'writer-terminal')
        request(self.root, self.route, dict(op='finish', ticket=ticket, state=state))

    def challenge(self, probe_id):
        """Only for authenticated site probes arriving through the real dispatch path."""
        guard.check(guard.valid_hash(probe_id), 'writer-probe')
        return request(self.root, self.route, dict(op='probe', id=probe_id))['result']

    @contextmanager
    def sqlite(self, db):
        """Own a single SQLite transaction. Caller cannot independently commit.

        Cross-store effects, external callbacks and deferred writes need their
        own terminal evidence. Never infer their outcome from this context.
        """
        guard.check(not db.in_transaction and
                    db.execute('PRAGMA synchronous').fetchone()[0] >= 2 and
                    db.execute('PRAGMA journal_mode').fetchone()[0] in
                    ('delete', 'truncate', 'persist', 'wal'), 'transaction-mode')
        ticket = self.begin()
        try:
            db.execute('BEGIN IMMEDIATE')
        except Exception:
            # No dispatch reached the writer if BEGIN conclusively failed.
            if not db.in_transaction:
                self.terminal(ticket, 'aborted')
            raise
        # A transaction flag alone cannot distinguish COMMIT followed by a
        # replacement BEGIN. Loss of this per-dispatch marker is ambiguous.
        marker = 'admission_' + secrets.token_hex(16)
        db.execute('SAVEPOINT ' + marker)
        try:
            yield guard.digest(ticket.encode())
        except BaseException:
            if db.in_transaction:
                db.execute('ROLLBACK TO ' + marker)
                db.execute('ROLLBACK')
                self.terminal(ticket, 'aborted')
            raise
        # Losing the terminal, or an unexpected implicit commit, must leave
        # an outstanding admission. Never replay the business operation.
        guard.check(db.in_transaction, 'unknown-terminal')
        db.execute('RELEASE ' + marker)
        db.execute('COMMIT')
        self.terminal(ticket, 'committed')
