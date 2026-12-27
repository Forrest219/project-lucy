/** Strictly metadata-only. This is a component of the existing WAL receipt,
 * never a second claim table or a replacement for the revision/ACK proof. */
import { z } from "zod";
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
export const delegatedReceipt = z.object({
  action: z.enum(["bind", "toggle", "constraints", "issue", "renew", "revoke"]),
  target: id, keyHash: digest, binding: digest, plan: z.string().uuid(), confirm: digest,
  delegation: id, issuer: id, subject: id.nullable(), validUntil: z.number().int().positive(),
  token: z.object({
    token_id: z.string().regex(/^[a-f0-9]{24}$/),
    token_display_hint: z.string().regex(/^[a-f0-9]{6}…[a-f0-9]{4}$/).nullable(),
    expires_at: z.string().datetime({ offset: true }).nullable()
  }).strict().optional()
}).strict();
export type DelegatedReceipt = z.infer<typeof delegatedReceipt>;
