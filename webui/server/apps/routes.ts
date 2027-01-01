/**
 * REQ-0393 (A1, ADJ-036): Fastify routes for personal static HTML report hosting.
 *
 * - Default OFF: returns 404 NOT_FOUND when `LUCY_APP_HOSTING_ENABLED` is not enabled
 *   or when running in unconfirmed split topology.
 * - Admin routes require Owner authority (`requireOwner`).
 * - Viewer routes (`/api/viewer/*`) use an independent `lucy_viewer_session` cookie
 *   and NEVER share or elevate to admin sessions.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { actorIdFromRequest, requireOwner } from "../auth/guard.js";
import { resolveCookieSecure } from "../auth/deployment-mode.js";
import {
  isAppHostingEnabled,
  isSplitTopologyBlocked,
  VIEWER_SESSION_COOKIE
} from "./config.js";
import { getAppHostingService } from "./runtime.js";
import type { AuthenticatedViewer, ServiceError } from "./service.js";

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function setViewerSessionCookie(reply: FastifyReply, token: string, expiresAtIso: string): void {
  const expMs = Date.parse(expiresAtIso);
  const maxAge = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
  const attrs = [
    `${VIEWER_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`
  ];
  if (resolveCookieSecure().secure) {
    attrs.push("Secure");
  }
  reply.header("Set-Cookie", attrs.join("; "));
}

function clearViewerSessionCookie(reply: FastifyReply): void {
  const attrs = [
    `${VIEWER_SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0"
  ];
  if (resolveCookieSecure().secure) {
    attrs.push("Secure");
  }
  reply.header("Set-Cookie", attrs.join("; "));
}

function sendDisabled404(reply: FastifyReply) {
  reply.header("Cache-Control", "no-store");
  return reply.status(404).send({
    ok: false,
    error: { code: "NOT_FOUND", message: "个人静态报告托管未启用" }
  });
}

function sendServiceError(reply: FastifyReply, err: ServiceError) {
  reply.header("Cache-Control", "no-store");
  return reply.status(err.status).send({
    ok: false,
    error: {
      code: err.code,
      message: err.message,
      ...(err.detail ? { detail: err.detail } : {})
    }
  });
}

function isHostingActive(): boolean {
  return isAppHostingEnabled() && !isSplitTopologyBlocked();
}

async function resolveViewerOr401(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<{ service: Awaited<ReturnType<typeof getAppHostingService>>; viewer: AuthenticatedViewer } | null> {
  reply.header("Cache-Control", "no-store");
  if (!isHostingActive()) {
    sendDisabled404(reply);
    return null;
  }
  const service = await getAppHostingService();
  const token = parseCookieValue(request.headers.cookie, VIEWER_SESSION_COOKIE);
  const viewer = service.authenticateViewerToken(token);
  if (!viewer) {
    reply.status(401).send({
      ok: false,
      error: { code: "VIEWER_AUTH_REQUIRED", message: "请先登录个人作者账号" }
    });
    return null;
  }
  return { service, viewer };
}

export function registerAppHostingRoutes(app: FastifyInstance): void {
  // ---------------------------------------------------------------------------
  // Owner Governance Routes (RoleDetail embedded panel + source/recovery control)
  // ---------------------------------------------------------------------------

  app.get<{ Params: { roleId: string } }>("/api/admin/roles/:roleId/app-authors", async (request, reply) => {
    if (!isHostingActive()) return sendDisabled404(reply);
    const owner = await requireOwner(request, reply);
    if (!owner) return;
    const service = await getAppHostingService();
    const authors = service.listRoleAuthors(request.params.roleId);
    const instance = service.store.getInstanceMeta();
    return { ok: true, enabled: true, roleId: request.params.roleId, instance, authors };
  });

  app.post<{
    Params: { roleId: string };
    Body: { username?: string; displayName?: string; agentId?: string; operationId?: string };
  }>("/api/admin/roles/:roleId/app-authors", async (request, reply) => {
    if (!isHostingActive()) return sendDisabled404(reply);
    const owner = await requireOwner(request, reply);
    if (!owner) return;
    const service = await getAppHostingService();
    const body = request.body ?? {};
    const res = service.provisionAuthor({
      ownerActor: actorIdFromRequest(request),
      username: String(body.username ?? ""),
      displayName: String(body.displayName ?? ""),
      agentId: String(body.agentId ?? ""),
      roleId: request.params.roleId,
      operationId: body.operationId
    });
    if (!res.ok) return sendServiceError(reply, res);
    return reply.status(201).send(res);
  });

  app.post<{
    Params: { roleId: string; authorUid: string };
    Body: { operationId?: string };
  }>("/api/admin/roles/:roleId/app-authors/:authorUid/reset", async (request, reply) => {
    if (!isHostingActive()) return sendDisabled404(reply);
    const owner = await requireOwner(request, reply);
    if (!owner) return;
    const service = await getAppHostingService();
    const res = service.resetAuthorActivation({
      ownerActor: actorIdFromRequest(request),
      authorUid: request.params.authorUid,
      operationId: request.body?.operationId
    });
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.post<{
    Params: { roleId: string; authorUid: string };
    Body: { operationId?: string };
  }>("/api/admin/roles/:roleId/app-authors/:authorUid/disable", async (request, reply) => {
    if (!isHostingActive()) return sendDisabled404(reply);
    const owner = await requireOwner(request, reply);
    if (!owner) return;
    const service = await getAppHostingService();
    const res = service.disableAuthor({
      ownerActor: actorIdFromRequest(request),
      authorUid: request.params.authorUid,
      operationId: request.body?.operationId
    });
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.post<{
    Body: { sourceKey?: string; operationId?: string };
  }>("/api/admin/app-hosting/revoke-source", async (request, reply) => {
    if (!isHostingActive()) return sendDisabled404(reply);
    const owner = await requireOwner(request, reply);
    if (!owner) return;
    const sourceKey = String(request.body?.sourceKey ?? "").trim();
    if (!sourceKey) {
      return reply.status(400).send({
        ok: false,
        error: { code: "SOURCE_KEY_REQUIRED", message: "请提供要撤权的来源标识" }
      });
    }
    const service = await getAppHostingService();
    const res = await service.revokeSourceAuthority({
      ownerActor: actorIdFromRequest(request),
      sourceKey,
      operationId: request.body?.operationId
    });
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.post<{
    Body: { action?: "check" | "unfreeze"; expectedMinEpoch?: number; operationId?: string };
  }>("/api/admin/app-hosting/recovery-check", async (request, reply) => {
    if (!isHostingActive()) return sendDisabled404(reply);
    const owner = await requireOwner(request, reply);
    if (!owner) return;
    const service = await getAppHostingService();
    if (request.body?.action === "unfreeze") {
      const meta = service.store.unfreezeAfterRecovery(actorIdFromRequest(request), request.body?.operationId || `unfreeze-${Date.now()}`);
      return { ok: true, instance: meta };
    }
    const result = await service.store.verifyRecoveryContinuity(request.body?.expectedMinEpoch);
    return { ok: true, recovery: result, instance: service.store.getInstanceMeta() };
  });

  // ---------------------------------------------------------------------------
  // Independent Author / Viewer Surface (`/api/viewer/*`)
  // ---------------------------------------------------------------------------

  app.get("/api/viewer/auth/status", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!isHostingActive()) return sendDisabled404(reply);
    const service = await getAppHostingService();
    const token = parseCookieValue(request.headers.cookie, VIEWER_SESSION_COOKIE);
    const viewer = service.authenticateViewerToken(token);
    const instance = service.store.getInstanceMeta();
    return {
      ok: true,
      authenticated: Boolean(viewer),
      recoveryFrozen: instance.recoveryFrozen,
      viewer: viewer
        ? {
            authorUid: viewer.authorUid,
            username: viewer.username,
            displayName: viewer.displayName,
            bindingId: viewer.bindingId,
            agentId: viewer.agentId,
            roleId: viewer.roleId,
            sessionExpiresAt: viewer.sessionExpiresAt
          }
        : null
    };
  });

  app.post<{
    Body: { username?: string; activationToken?: string; password?: string };
  }>("/api/viewer/auth/activate", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!isHostingActive()) return sendDisabled404(reply);
    const service = await getAppHostingService();
    const res = await service.activateAuthor({
      username: String(request.body?.username ?? ""),
      activationToken: String(request.body?.activationToken ?? ""),
      password: String(request.body?.password ?? "")
    });
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.post<{
    Body: { username?: string; password?: string };
  }>("/api/viewer/auth/login", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!isHostingActive()) return sendDisabled404(reply);
    const service = await getAppHostingService();
    const res = await service.loginAuthor({
      username: String(request.body?.username ?? ""),
      password: String(request.body?.password ?? "")
    });
    if (!res.ok) return sendServiceError(reply, res);
    setViewerSessionCookie(reply, res.sessionToken, res.expiresAt);
    return {
      ok: true,
      viewer: {
        authorUid: res.viewer.authorUid,
        username: res.viewer.username,
        displayName: res.viewer.displayName,
        bindingId: res.viewer.bindingId,
        agentId: res.viewer.agentId,
        roleId: res.viewer.roleId,
        sessionExpiresAt: res.viewer.sessionExpiresAt
      }
    };
  });

  app.post("/api/viewer/auth/logout", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!isHostingActive()) return sendDisabled404(reply);
    const service = await getAppHostingService();
    const token = parseCookieValue(request.headers.cookie, VIEWER_SESSION_COOKIE);
    service.logoutViewer(token);
    clearViewerSessionCookie(reply);
    return { ok: true };
  });

  app.get<{ Params: { correlationId: string } }>("/api/viewer/intents/:correlationId", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const res = ctx.service.inspectCaptureIntentForAuthor(ctx.viewer, request.params.correlationId);
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.post<{ Params: { correlationId: string } }>("/api/viewer/intents/:correlationId/approve", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const res = ctx.service.approveCaptureIntent(ctx.viewer, request.params.correlationId);
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.post<{ Params: { correlationId: string } }>("/api/viewer/intents/:correlationId/cancel", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const res = ctx.service.cancelCaptureIntent(ctx.viewer, request.params.correlationId);
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.get("/api/viewer/apps", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const reports = ctx.service.listAuthorReports(ctx.viewer).map((r) => ({
      reportId: r.reportId,
      slug: r.slug,
      version: r.version,
      status: r.status,
      title: r.title,
      sourceKey: r.sourceKey,
      readVersion: r.readVersion,
      businessAsOf: r.businessAsOf,
      confirmedAt: r.confirmedAt,
      stoppedAt: r.stoppedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt
    }));
    return { ok: true, reports };
  });

  app.get<{ Params: { slug: string } }>("/api/viewer/apps/:slug/meta", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const res = ctx.service.getAuthorReportMeta(ctx.viewer, request.params.slug);
    if (!res.ok) return sendServiceError(reply, res);
    return {
      ok: true,
      report: {
        reportId: res.report.reportId,
        slug: res.report.slug,
        version: res.report.version,
        status: res.report.status,
        title: res.report.title,
        sourceKey: res.report.sourceKey,
        readVersion: res.report.readVersion,
        businessAsOf: res.report.businessAsOf,
        contentDigest: res.report.contentDigest,
        confirmedAt: res.report.confirmedAt,
        stoppedAt: res.report.stoppedAt,
        createdAt: res.report.createdAt,
        updatedAt: res.report.updatedAt
      },
      summary: res.summary,
      approvedSummaryText: res.approvedSummaryText,
      canConfirm: res.canConfirm,
      canReadBundle: res.canReadBundle
    };
  });

  app.get<{ Params: { slug: string } }>("/api/viewer/apps/:slug/bundle", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const res = await ctx.service.getAuthorReportBundle(ctx.viewer, request.params.slug);
    if (!res.ok) return sendServiceError(reply, res);

    // Register in-process stream barrier during response flush
    const unregister = ctx.service.registerInflightStream({
      authorUid: ctx.viewer.authorUid,
      reportId: res.report.reportId,
      sourceKey: res.report.sourceKey,
      res: reply.raw
    });
    reply.raw.once("close", unregister);
    reply.raw.once("finish", unregister);

    return {
      ok: true,
      report: {
        reportId: res.report.reportId,
        slug: res.report.slug,
        version: res.report.version,
        status: res.report.status,
        title: res.report.title,
        businessAsOf: res.report.businessAsOf
      },
      html: res.html,
      contentDigest: res.contentDigest,
      approvedSummaryText: res.approvedSummaryText,
      summary: res.summary,
      lease: res.lease
    };
  });

  app.post<{
    Params: { slug: string };
    Body: { contentDigest?: string };
  }>("/api/viewer/apps/:slug/lease", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const res = ctx.service.verifyAuthorLease(ctx.viewer, request.params.slug, request.body?.contentDigest);
    if (!res.ok) return sendServiceError(reply, res);
    return res;
  });

  app.post<{
    Params: { slug: string };
    Body: { action?: "confirm" | "stop" | "delete"; expectedVersion?: number; operationId?: string };
  }>("/api/viewer/apps/:slug/actions", async (request, reply) => {
    const ctx = await resolveViewerOr401(request, reply);
    if (!ctx) return;
    const action = request.body?.action;
    if (action !== "confirm" && action !== "stop" && action !== "delete") {
      return reply.status(400).send({
        ok: false,
        error: { code: "INVALID_ACTION", message: "仅支持 confirm、stop 或 delete 操作" }
      });
    }
    const res = await ctx.service.performAuthorAction({
      viewer: ctx.viewer,
      slug: request.params.slug,
      action,
      expectedVersion: request.body?.expectedVersion,
      operationId: request.body?.operationId
    });
    if (!res.ok) return sendServiceError(reply, res);
    return {
      ok: true,
      report: {
        reportId: res.report.reportId,
        slug: res.report.slug,
        version: res.report.version,
        status: res.report.status,
        confirmedAt: res.report.confirmedAt,
        stoppedAt: res.report.stoppedAt,
        deletedAt: res.report.deletedAt
      }
    };
  });
}
