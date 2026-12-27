"""Metadata inventory must stay aligned with the installed site protocol."""
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

import site_preflight as pre
import site_collector as site


class Inventory(TestCase):
    def test_no_broker_can_substitute_for_a_provider(self):
        # Simulate an installation with its admission sockets intact but no
        # independent proof producers. No production file contents are read.
        def metadata(path, *args, **kwargs):
            return not path.name.startswith('site-') or path.name == 'site-collector'
        with patch.object(pre, 'private', side_effect=metadata), \
                patch.object(Path, 'stat') as info:
            info.return_value.st_size = 1
            info.return_value.st_mode = 0o100700
            result = pre.inspect()
        self.assertEqual(result['result'], 'BLOCKED')
        self.assertFalse(result['switchAuthorized'])
        missing = set(result['missingOrUnsafe'])
        roles = set(site.ROLES.values()) | set(site.ROUTES)
        self.assertEqual({x.split('/')[1] for x in missing if x.startswith('provider/')}, roles)
        self.assertEqual({x.split('/')[1] for x in missing if x.startswith('publicKey/')},
                         roles | {'offhost'})
