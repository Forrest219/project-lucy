import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { loadAllSkills, getSkillByUri, parseSkillMarkdown, invalidateSkillsCache } from "../skills/loader.js";
import { validateSkill } from "../skills/validator.js";
import { exportSkillPackage } from "../skills/exporter.js";
import {
  createSkillFile,
  deleteSkillFile,
  previewCreateSkillFile,
  previewUpdateSkillFile,
  SkillWriteError,
  updateSkillFile,
  type SkillWriteInput
} from "../skills/writer.js";
import { resolveProjectRoot } from "../project.js";
import { trustedActorFromRequest } from "../security/request-actor.js";
import { resolveMcpEndpoint } from "../runtime-config.js";
import type { SkillClientTarget, SkillWithValidation } from "../skills/types.js";
import { assessCapacity } from "../context-capacity.js";

function advertisedMcpUrl(override?: string): string | null {
  const trimmed = override?.trim();
  if (trimmed) return trimmed;
  return resolveMcpEndpoint().url;
}

function writeErrorReply(reply: FastifyReply, err: unknown) {
  if (err instanceof SkillWriteError) {
    return reply.status(err.statusCode).send({ ok: false, error: err.message });
  }
  return reply.status(500).send({
    ok: false,
    error: err instanceof Error ? err.message : String(err)
  });
}

export function registerSkillsRoutes(app: FastifyInstance): void {
  app.get("/api/skills", async (
    req: FastifyRequest<{ Querystring: { includeContent?: string } }>,
    reply: FastifyReply
  ) => {
    try {
      const skills = await loadAllSkills();
      const withValidation: SkillWithValidation[] = await Promise.all(
        skills.map(async (skill) => {
          const validation = await validateSkill(skill);
          return { ...skill, validation };
        })
      );
      const skillsForResponse = req.query.includeContent === "false"
        ? withValidation.map(({ content: _content, raw: _raw, filePath: _filePath, ...summary }) => summary)
        : withValidation;
      return reply.send({ ok: true, count: skillsForResponse.length, skills: skillsForResponse });
    } catch (err) {
      return reply.status(500).send({
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  });

  app.post("/api/skills/preview", async (
    req: FastifyRequest<{ Body: SkillWriteInput }>,
    reply: FastifyReply
  ) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const preview = await previewCreateSkillFile(projectRoot, req.body ?? {});
      const capacity = await assessCapacity("skill", preview.proposedMarkdown);
      return reply.send({ ok: true, preview, capacity });
    } catch (err) {
      return writeErrorReply(reply, err);
    }
  });

  app.post("/api/skills", async (req: FastifyRequest<{ Body: SkillWriteInput }>, reply: FastifyReply) => {
    try {
      const projectRoot = await resolveProjectRoot();
      const skill = await createSkillFile(projectRoot, req.body ?? {}, trustedActorFromRequest(req));
      const capacity = await assessCapacity("skill", skill.raw);
      return reply.status(201).send({ ok: true, skill, capacity });
    } catch (err) {
      return writeErrorReply(reply, err);
    }
  });

  app.post(
    "/api/skills/validate",
    async (req: FastifyRequest<{ Body: { rawContent?: string; filePath?: string } }>, reply: FastifyReply) => {
      const rawContent = req.body?.rawContent;
      if (typeof rawContent !== "string") {
        return reply.status(400).send({ ok: false, error: "rawContent must be a string" });
      }
      try {
        const projectRoot = await resolveProjectRoot();
        const filePath = req.body?.filePath || "skills/custom/temp.skill.md";
        const parsed = parseSkillMarkdown(rawContent, filePath, projectRoot);
        if (!parsed) {
          return reply.send({
            ok: true,
            valid: false,
            issues: [
              {
                code: "skill_frontmatter_invalid",
                type: "error",
                field: "frontmatter",
                message: "无法解析 YAML frontmatter，或缺少必填的 name 字段。"
              }
            ]
          });
        }
        const validation = await validateSkill(parsed);
        return reply.send({
          ok: true,
          valid: validation.valid,
          issues: validation.issues,
          skill: parsed
        });
      } catch (err) {
        return reply.status(500).send({
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  );

  app.get(
    "/api/skills/export",
    async (req: FastifyRequest<{ Querystring: { target?: string; proxyUrl?: string } }>, reply: FastifyReply) => {
      const target = (req.query.target as SkillClientTarget) || "all";
      const proxyUrl = advertisedMcpUrl(req.query.proxyUrl);
      if (!proxyUrl) {
        return reply.status(400).send({
          ok: false,
          error: "Lucy MCP endpoint is unavailable. Configure LUCY_PUBLIC_MCP_URL or pass proxyUrl."
        });
      }
      try {
        const skills = await loadAllSkills();
        return reply.send({ ok: true, bundle: exportSkillPackage(skills, target, { proxyUrl }) });
      } catch (err) {
        return reply.status(500).send({
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  );

  app.post(
    "/api/skills/export",
    async (
      req: FastifyRequest<{ Body: { target?: string; proxyUrl?: string; skills?: string[] } }>,
      reply: FastifyReply
    ) => {
      const target = (req.body?.target as SkillClientTarget) || "all";
      const proxyUrl = advertisedMcpUrl(req.body?.proxyUrl);
      if (!proxyUrl) {
        return reply.status(400).send({
          ok: false,
          error: "Lucy MCP endpoint is unavailable. Configure LUCY_PUBLIC_MCP_URL or pass proxyUrl."
        });
      }
      try {
        let skills = await loadAllSkills();
        const requestedNames = req.body?.skills;
        if (Array.isArray(requestedNames) && requestedNames.length > 0) {
          const nameSet = new Set(requestedNames.map((n) => n.toLowerCase()));
          skills = skills.filter(
            (s) => nameSet.has(s.name.toLowerCase()) || nameSet.has(s.uri.toLowerCase())
          );
        }
        return reply.send({ ok: true, bundle: exportSkillPackage(skills, target, { proxyUrl }) });
      } catch (err) {
        return reply.status(500).send({
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  );

  app.post("/api/skills/reload", async (_req: FastifyRequest, reply: FastifyReply) => {
    try {
      invalidateSkillsCache();
      const skills = await loadAllSkills();
      return reply.send({ ok: true, reloadedCount: skills.length });
    } catch (err) {
      return reply.status(500).send({
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  });

  app.get(
    "/api/skills/:domain/:name",
    async (req: FastifyRequest<{ Params: { domain: string; name: string } }>, reply: FastifyReply) => {
      const { domain, name } = req.params;
      try {
        const skill = await getSkillByUri(`lucy-skill://${domain}/${name}`);
        if (!skill) {
          return reply.status(404).send({
            ok: false,
            error: `Skill "${name}" in domain "${domain}" not found`
          });
        }
        return reply.send({ ok: true, skill: { ...skill, validation: await validateSkill(skill) } });
      } catch (err) {
        return reply.status(500).send({
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  );

  app.put(
    "/api/skills/:domain/:name",
    async (
      req: FastifyRequest<{ Params: { domain: string; name: string }; Body: SkillWriteInput }>,
      reply: FastifyReply
    ) => {
      try {
        const projectRoot = await resolveProjectRoot();
        const skill = await updateSkillFile(
          projectRoot,
          req.params.domain,
          req.params.name,
          req.body ?? {},
          trustedActorFromRequest(req)
        );
        const capacity = await assessCapacity("skill", skill.raw);
        return reply.send({ ok: true, skill, capacity });
      } catch (err) {
        return writeErrorReply(reply, err);
      }
    }
  );

  app.post(
    "/api/skills/:domain/:name/preview",
    async (
      req: FastifyRequest<{ Params: { domain: string; name: string }; Body: SkillWriteInput }>,
      reply: FastifyReply
    ) => {
      try {
        const projectRoot = await resolveProjectRoot();
        const preview = await previewUpdateSkillFile(
          projectRoot,
          req.params.domain,
          req.params.name,
          req.body ?? {}
        );
        const capacity = await assessCapacity("skill", preview.proposedMarkdown);
        return reply.send({ ok: true, preview, capacity });
      } catch (err) {
        return writeErrorReply(reply, err);
      }
    }
  );

  app.delete(
    "/api/skills/:domain/:name",
    async (
      req: FastifyRequest<{
        Params: { domain: string; name: string };
        Body: { expected_version?: string };
      }>,
      reply: FastifyReply
    ) => {
      try {
        const projectRoot = await resolveProjectRoot();
        const result = await deleteSkillFile(
          projectRoot,
          req.params.domain,
          req.params.name,
          req.body?.expected_version,
          trustedActorFromRequest(req)
        );
        return reply.send({ ok: true, ...result });
      } catch (err) {
        return writeErrorReply(reply, err);
      }
    }
  );
}
