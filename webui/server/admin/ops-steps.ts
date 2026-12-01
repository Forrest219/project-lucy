import type { FastifyInstance } from "fastify";
import { parseAdminListPageQuery, sliceAdminListPage } from "./admin-list-pagination.js";
import { getOpsStepJournal } from "../runtime/ops-step-journal.js";

type OpsStepReadInjector = (token: string | undefined) => Promise<void>;

let readInjector: OpsStepReadInjector | null = null;

/** Test-only hook. Production never registers an injector. */
export function setOpsStepReadInjector(injector: OpsStepReadInjector | null): void {
  readInjector = injector;
}

type OpsStepFilters = {
  opId?: string;
  op?: string;
  step?: string;
  state?: string;
  status?: string;
  search?: string;
  uatFault?: string;
  page?: string;
  pageSize?: string;
};

type FilterableOpsStepView = {
  opId: string;
  op: string;
  step: string;
  state: string;
  reasonCode: string;
};

const STATUS_VALUES = new Set(["running", "ended", "previous_incomplete"]);

/** REQ-0145 — search spans the filtered full set, not just the current page. */
function searchNeedle(filters: OpsStepFilters): string | undefined {
  const trimmed = filters.search?.trim();
  return trimmed ? trimmed.toLowerCase() : undefined;
}

function matchesSearch(view: FilterableOpsStepView, needle: string | undefined): boolean {
  if (!needle) return true;
  return [view.opId, view.op, view.step, view.reasonCode]
    .some((value) => value.toLowerCase().includes(needle));
}

function matchesExactFilters(view: FilterableOpsStepView, filters: OpsStepFilters): boolean {
  return (filters.opId === undefined || view.opId === filters.opId)
    && (filters.op === undefined || view.op === filters.op)
    && (filters.step === undefined || view.step === filters.step)
    && (filters.state === undefined || view.state === filters.state);
}

function matchesStatus(view: FilterableOpsStepView, filters: OpsStepFilters, inFlight: boolean): boolean {
  const status = filters.status && STATUS_VALUES.has(filters.status) ? filters.status : "all";
  if (status === "all") return true;
  if (status === "running") return inFlight;
  if (status === "previous_incomplete") return !inFlight && view.state === "previous_incomplete";
  return !inFlight && view.state !== "previous_incomplete";
}

function filterHistory(history: readonly FilterableOpsStepView[], filters: OpsStepFilters): FilterableOpsStepView[] {
  const needle = searchNeedle(filters);
  return history.filter(
    (view) => matchesExactFilters(view, filters) && matchesStatus(view, filters, false) && matchesSearch(view, needle)
  );
}

function filterInFlight(inFlight: readonly FilterableOpsStepView[], filters: OpsStepFilters): FilterableOpsStepView[] {
  const needle = searchNeedle(filters);
  return inFlight.filter(
    (view) => matchesExactFilters(view, filters) && matchesStatus(view, filters, true) && matchesSearch(view, needle)
  );
}

export function registerOpsStepRoutes(app: FastifyInstance): void {
  app.get<{ Querystring: OpsStepFilters }>("/api/admin/ops-steps", async (request, reply) => {
    const pageParsed = parseAdminListPageQuery(request.query);
    if (!pageParsed.ok) {
      return reply.status(400).send({ ok: false, error: { code: pageParsed.code, message: pageParsed.message } });
    }
    await readInjector?.(request.query.uatFault);
    const readModel = getOpsStepJournal().read();
    const historyFiltered = filterHistory(readModel.history, request.query);
    const historyPage = sliceAdminListPage(historyFiltered, pageParsed.page, pageParsed.pageSize);
    return {
      ok: true,
      data: {
        ...readModel,
        history: historyPage.items,
        page: historyPage.page,
        inFlight: filterInFlight(readModel.inFlight, request.query)
      }
    };
  });
}
