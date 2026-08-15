import { z } from "zod";

export const policySchema = z.object({
  version: z.string().min(1),
  allowedOrigins: z.array(z.url()).min(1),
  allowedRoutePatterns: z.array(z.string().min(1)).min(1),
  allowedActions: z
    .array(z.enum(["navigate", "click", "fill", "select", "wait", "extract"]))
    .min(1),
  riskHandling: z.object({
    safe: z.literal("allow"),
    reversible: z.enum(["allow", "require_human"]),
    risky: z.enum(["block", "require_human"]),
    irreversible: z.enum(["block", "require_human"]),
  }),
  maxSteps: z.number().int().positive().max(100),
  runTimeoutMs: z
    .number()
    .int()
    .positive()
    .max(30 * 60_000),
  sensitiveFieldPatterns: z.array(z.string().min(1)),
});

const defaultPolicyValues = {
  version: "1.0",
  allowedOrigins: ["http://127.0.0.1:4310"],
  allowedRoutePatterns: ["^/$", "^/members(?:/.*)?$", "^/session(?:/.*)?$"],
  allowedActions: ["navigate", "click", "fill", "select", "wait", "extract"],
  riskHandling: {
    safe: "allow",
    reversible: "allow",
    risky: "require_human",
    irreversible: "block",
  },
  maxSteps: 20,
  runTimeoutMs: 120_000,
  sensitiveFieldPatterns: [
    "password",
    "secret",
    "token",
    "authorization",
    "member_id",
    "memberId",
    "account_number",
    "ssn",
    "balance",
  ],
} as const;

export const createPolicy = (baseUrl = "http://127.0.0.1:4310") =>
  policySchema.parse({
    ...defaultPolicyValues,
    allowedOrigins: [new URL(baseUrl).origin],
  });

export const defaultPolicy = createPolicy();

export type Policy = z.infer<typeof policySchema>;
