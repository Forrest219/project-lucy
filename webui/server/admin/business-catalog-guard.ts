import { resolveDeploymentMode } from "../auth/deployment-mode.js";
import type { FastifyRequest, FastifyReply } from "fastify";
import { BUSINESS_DECLARATION } from "../../src/lib/businessCatalog.js";
import { requireOwnerForOps } from "../auth/guard.js";
import { globalBindingError, isGlobal } from "../proxy/business-catalog.js";
import type { YamlAccessConfig, YamlRole, YamlUser } from "./access-config.js";

/** The normal RACS path verifies actor, payload, object version, catalog and operation.
 * Never let a client drop to the legacy version-only protocol for a new global grant. */
export async function requireCatalogIntent(request: FastifyRequest, reply: FastifyReply,
  dryRun: boolean, granting: boolean): Promise<boolean> {
  if (!(await requireOwnerForOps(request, reply, "仅所有者可以管理全启用表授权"))) return false;
  // S3: enable new grants only in development until the upgrade and
  // single-gateway cutoff suites are qualified. Never block revocation.
  if (granting && resolveDeploymentMode() !== "development") {
    reply.status(409).send({ ok: false, error: { code: "BUSINESS_CATALOG_NOT_READY",
      message: "全启用表暂仅开放开发环境验证，请继续使用指定表或指定连接。" } });
    return false;
  }
  if (dryRun) return true;
  const body = request.body as Record<string, unknown> | undefined;
  if (!body?.baseObjectVersion || !body.previewToken || !body.operationId ||
      (granting && body.scopeDeclaration !== BUSINESS_DECLARATION)) {
    reply.status(409).send({ ok: false, error: { code: "SCOPE_CONFIRMATION_REQUIRED",
      message: "请在新版管理页面重新预览并确认授权范围" } });
    return false;
  }
  return true;
}

function reject(reply: FastifyReply, message: string) {
  reply.status(400).send({ ok: false, error: { code: "INVALID_GLOBAL_BINDING", message } });
  return false;
}

export async function checkAgentCatalogChange(request: FastifyRequest, reply: FastifyReply,
  config: YamlAccessConfig, before: readonly string[], after: readonly string[], user: YamlUser, dryRun: boolean,
  enabling = false) {
  const globalId = (id: string) => isGlobal(config.roles?.[id]);
  if (!before.some(globalId) && !after.some(globalId)) return true;
  const added = after.filter(id => !before.includes(id));
  const granting = added.some(globalId) || (enabling && after.some(globalId));
  if (granting && added.length > 1) return reject(reply, "全启用表须逐个绑定，请单独确认");
  if (granting) {
    if (!(await requireCatalogIntent(request, reply, dryRun, true))) return false;
  } else if (!(await requireOwnerForOps(request, reply))) return false;
  const conflict = globalBindingError(config.roles, after, user);
  return conflict ? reject(reply, conflict) : true;
}

// Validate in the final write window as well as preview. Editing a second role
// must not silently add Ops, a scoped row policy or platform usage to a G user.
export function checkCatalogRoleUpdate(config: YamlAccessConfig, id: string, next: YamlRole, reply: FastifyReply) {
  const old = config.roles?.[id];
  const switching = isGlobal(next) && !isGlobal(old);
  if (switching && (old?.allow?.ops?.length || old?.allow?.tableSelectors?.some(s => s.row_policy || s.row_access === "scoped"))) {
    return reject(reply, "请另存为独立的授权角色");
  }
  if (!switching && !Object.values(config.roles ?? {}).some(isGlobal)) return true;
  const roles = { ...config.roles, [id]: next };
  for (const user of config.users) {
    const ids = user.roles ?? (user.role ? [user.role] : []);
    if (!ids.includes(id)) continue;
    if (switching) return reject(reply, "已绑定的授权角色不能直接改为全启用表，请另存后单独绑定");
    const conflict = globalBindingError(roles, ids, user);
    if (conflict) return reject(reply, conflict);
  }
  return true;
}
