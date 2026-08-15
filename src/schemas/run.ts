import { z } from "zod";
import { actionSchema, conditionSchema, targetSchema } from "./capability.js";

export const runModeSchema = z.enum(["discovery", "replay"]);

export const failureCategorySchema = z.enum([
  "policy_blocked",
  "invalid_input",
  "target_not_found",
  "ambiguous_target",
  "timeout",
  "checkpoint_failed",
  "permission_denied",
  "session_expired",
  "unexpected_dialog",
  "transient_app_error",
  "app_error",
  "model_error",
  "max_steps",
  "human_declined",
  "internal_error",
]);

const evidenceReferenceSchema = z.object({
  kind: z.enum(["screenshot", "dom_snapshot", "trace", "log", "artifact"]),
  path: z.string().min(1),
  redacted: z.boolean(),
});

const resultBaseSchema = z.object({
  runId: z.string().min(1),
  capabilityId: z.string().optional(),
  mode: runModeSchema,
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  evidence: z.array(evidenceReferenceSchema),
  artifactPath: z.string().optional(),
});

export const runResultSchema = z.discriminatedUnion("status", [
  resultBaseSchema.extend({
    status: z.literal("success"),
    outputs: z.record(z.string(), z.unknown()),
  }),
  resultBaseSchema.extend({
    status: z.literal("business_outcome"),
    code: z.string().min(1),
    message: z.string().min(1),
    outputs: z.record(z.string(), z.unknown()).default({}),
  }),
  resultBaseSchema.extend({
    status: z.literal("failure"),
    category: failureCategorySchema,
    message: z.string().min(1),
    stepId: z.string().optional(),
    expected: z.string().optional(),
    observed: z.string().optional(),
    recoverable: z.boolean(),
  }),
]);

export const interventionRequestSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  capabilityId: z.string().optional(),
  goal: z.string().min(1),
  stepId: z.string().optional(),
  reason: z.string().min(1),
  requestedAction: z.string().min(1),
  currentUrl: z.string().min(1),
  screenshotPath: z.string().optional(),
  status: z.enum(["pending", "claimed", "resolved", "declined"]),
  controller: z.enum(["automation", "human", "none"]),
  requestedAt: z.iso.datetime(),
  claimedBy: z.string().optional(),
  resolvedAt: z.iso.datetime().optional(),
  resolutionNote: z.string().optional(),
});

const discoveredTargetSchema = targetSchema.extend({
  confidence: z.number().min(0).max(1),
});

export const discoveryDecisionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("act"),
    reasoning: z.string().min(1),
    action: actionSchema,
    targetAssessment: discoveredTargetSchema.optional(),
    successSignal: conditionSchema.optional(),
  }),
  z.object({
    kind: z.literal("complete"),
    reasoning: z.string().min(1),
    summary: z.string().min(1),
  }),
  z.object({
    kind: z.literal("escalate"),
    reasoning: z.string().min(1),
    requestedAction: z.string().min(1),
  }),
]);

export const evidenceEventSchema = z.object({
  sequence: z.number().int().nonnegative(),
  timestamp: z.iso.datetime(),
  runId: z.string().min(1),
  mode: runModeSchema,
  type: z.enum([
    "run_started",
    "observation",
    "model_decision",
    "policy_decision",
    "action_started",
    "action_completed",
    "action_failed",
    "retry",
    "business_outcome",
    "checkpoint",
    "control_transfer",
    "intervention",
    "run_completed",
  ]),
  stepId: z.string().optional(),
  data: z.record(z.string(), z.unknown()),
});

export type FailureCategory = z.infer<typeof failureCategorySchema>;
export type RunResult = z.infer<typeof runResultSchema>;
export type InterventionRequest = z.infer<typeof interventionRequestSchema>;
export type DiscoveryDecision = z.infer<typeof discoveryDecisionSchema>;
export type EvidenceEvent = z.infer<typeof evidenceEventSchema>;
