import { z } from "zod";

export const jsonPrimitiveSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

export type JsonPrimitive = z.infer<typeof jsonPrimitiveSchema>;

const valueTypeSchema = z.enum(["string", "integer", "boolean", "money"]);

export const parameterSchema = z.object({
  type: valueTypeSchema,
  description: z.string().min(1),
  required: z.boolean().default(true),
  sensitive: z.boolean().default(false),
  pattern: z.string().optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  exampleRedacted: z.string().optional(),
});

export const outputSchema = z.object({
  type: valueTypeSchema,
  description: z.string().min(1),
  sensitive: z.boolean().default(false),
  currency: z.string().length(3).optional(),
});

const accessibleRoleSchema = z.enum([
  "button",
  "checkbox",
  "combobox",
  "dialog",
  "heading",
  "link",
  "listbox",
  "menuitem",
  "option",
  "radio",
  "row",
  "table",
  "textbox",
]);

const locatorStrategySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("accessible"),
    role: accessibleRoleSchema,
    name: z.string().min(1),
    exact: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("label"),
    text: z.string().min(1),
    exact: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("text"),
    text: z.string().min(1),
    exact: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("css"),
    selector: z.string().min(1),
  }),
  z.object({
    kind: z.literal("coordinates"),
    x: z.number().nonnegative(),
    y: z.number().nonnegative(),
    referenceWidth: z.number().positive(),
    referenceHeight: z.number().positive(),
  }),
]);

export const targetSchema = z.object({
  description: z.string().min(1),
  strategies: z.array(locatorStrategySchema).min(1),
  requireUnique: z.boolean().default(true),
});

export const conditionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("url"),
    pattern: z.string().min(1),
  }),
  z.object({
    kind: z.literal("visible"),
    target: targetSchema,
  }),
  z.object({
    kind: z.literal("hidden"),
    target: targetSchema,
  }),
  z.object({
    kind: z.literal("text"),
    target: targetSchema,
    pattern: z.string().min(1),
  }),
  z.object({
    kind: z.literal("title"),
    pattern: z.string().min(1),
  }),
]);

const retryPolicySchema = z.object({
  attempts: z.number().int().min(1).max(5).default(1),
  backoffMs: z.number().int().nonnegative().max(10_000).default(250),
  retryOn: z
    .array(z.enum(["timeout", "target_not_found", "transient_app_error"]))
    .default(["timeout"]),
});

export const actionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("navigate"),
    urlTemplate: z.string().min(1),
  }),
  z.object({
    kind: z.literal("click"),
    target: targetSchema,
  }),
  z.object({
    kind: z.literal("fill"),
    target: targetSchema,
    valueTemplate: z.string(),
  }),
  z.object({
    kind: z.literal("select"),
    target: targetSchema,
    valueTemplate: z.string(),
  }),
  z.object({
    kind: z.literal("wait"),
    condition: conditionSchema,
    timeoutMs: z.number().int().positive().max(60_000).default(10_000),
  }),
  z.object({
    kind: z.literal("extract"),
    target: targetSchema,
    output: z.string().min(1),
    transform: z.enum(["text", "trim", "money", "integer"]).default("trim"),
  }),
]);

export const capabilityStepSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  description: z.string().min(1),
  action: actionSchema,
  risk: z.enum(["safe", "reversible", "risky", "irreversible"]),
  timeoutMs: z.number().int().positive().max(60_000).default(10_000),
  retry: retryPolicySchema.default({
    attempts: 1,
    backoffMs: 250,
    retryOn: ["timeout"],
  }),
  preconditions: z.array(conditionSchema).default([]),
  postconditions: z.array(conditionSchema).default([]),
});

export const businessOutcomeSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  description: z.string().min(1),
  when: z.array(conditionSchema).min(1),
  terminal: z.boolean().default(true),
});

export const compatibilitySchema = z.object({
  application: z.string().min(1),
  vendor: z.string().min(1),
  product: z.string().min(1),
  versions: z.array(z.string().min(1)).min(1),
  surface: z.enum(["web", "legacy_web", "desktop"]),
  routePatterns: z.array(z.string().min(1)).min(1),
});

export const capabilitySchema = z.object({
  schemaVersion: z.literal("1.0"),
  id: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  status: z.enum(["draft", "approved", "retired"]),
  name: z.string().min(1),
  description: z.string().min(1),
  createdAt: z.iso.datetime(),
  compatibility: compatibilitySchema,
  inputs: z.record(z.string(), parameterSchema),
  outputs: z.record(z.string(), outputSchema),
  steps: z.array(capabilityStepSchema).min(1),
  businessOutcomes: z.array(businessOutcomeSchema).default([]),
  checkpoint: z.array(conditionSchema).min(1),
  metadata: z.object({
    discoveredBy: z.enum(["llm", "human", "fixture"]),
    sourceRunId: z.string().min(1),
    reviewedBy: z.string().optional(),
    notes: z.array(z.string()).default([]),
  }),
});

export type ParameterDefinition = z.infer<typeof parameterSchema>;
export type OutputDefinition = z.infer<typeof outputSchema>;
export type LocatorStrategy = z.infer<typeof locatorStrategySchema>;
export type Target = z.infer<typeof targetSchema>;
export type Condition = z.infer<typeof conditionSchema>;
export type CapabilityAction = z.infer<typeof actionSchema>;
export type CapabilityStep = z.infer<typeof capabilityStepSchema>;
export type Capability = z.infer<typeof capabilitySchema>;
