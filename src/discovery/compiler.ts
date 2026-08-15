import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  capabilitySchema,
  type Capability,
  type CapabilityAction,
  type CapabilityStep,
  type OutputDefinition,
  type ParameterDefinition,
} from "../schemas/capability.js";
import { parameterizeAction } from "../core/template.js";
import type { SurfaceObservation } from "../core/types.js";
import type { ApplicationProfile } from "./profile-types.js";

export type RecordedDiscoveryStep = {
  action: CapabilityAction;
  risk: CapabilityStep["risk"];
  reasoning: string;
};

export type DiscoveryContract = {
  id: string;
  name: string;
  description: string;
  inputs: Record<string, unknown>;
  inputHints?: Record<string, Partial<ParameterDefinition>>;
  outputs: Record<string, OutputDefinition>;
};

export const compileCapability = (options: {
  contract: DiscoveryContract;
  profile: ApplicationProfile;
  trace: RecordedDiscoveryStep[];
  entryPoint: string;
  finalObservation: SurfaceObservation;
  runId: string;
}): Capability => {
  const traceWithEntryPoint = startsWithEntryNavigation(
    options.trace,
    options.entryPoint,
  )
    ? options.trace
    : [
        {
          action: {
            kind: "navigate" as const,
            urlTemplate: options.entryPoint,
          },
          risk: "safe" as const,
          reasoning: "Open the capability entry point.",
        },
        ...options.trace,
      ];

  const steps = traceWithEntryPoint.map((recorded, index): CapabilityStep => ({
    id: `${recorded.action.kind}_${String(index + 1).padStart(2, "0")}`,
    description: conciseDescription(recorded),
    action: parameterizeAction(recorded.action, options.contract.inputs),
    risk: recorded.risk,
    timeoutMs:
      recorded.action.kind === "wait" ? recorded.action.timeoutMs : 10_000,
    retry: {
      attempts: ["navigate", "click", "wait"].includes(recorded.action.kind)
        ? 2
        : 1,
      backoffMs: 400,
      retryOn: ["timeout", "transient_app_error"],
    },
    preconditions: [],
    postconditions: [],
  }));

  const artifact = capabilitySchema.parse({
    schemaVersion: "1.0",
    id: options.contract.id,
    version: "1.0.0",
    status: "draft",
    name: options.contract.name,
    description: options.contract.description,
    createdAt: new Date().toISOString(),
    compatibility: options.profile.compatibility,
    inputs: inferParameters(
      options.contract.inputs,
      options.contract.inputHints,
    ),
    outputs: options.contract.outputs,
    steps,
    businessOutcomes: options.profile.businessOutcomes,
    checkpoint: [
      {
        kind: "url",
        pattern: canonicalUrlPattern(
          options.finalObservation.url,
          options.contract.inputs,
        ),
      },
      {
        kind: "title",
        pattern: `^${escapeRegex(options.finalObservation.title)}$`,
      },
    ],
    metadata: {
      discoveredBy: "llm",
      sourceRunId: options.runId,
      notes: [
        "Generated from schema-validated decisions; the raw model transcript is not executable.",
        "Draft artifacts require review and approval before unattended production replay.",
      ],
    },
  });

  assertNoRuntimeValues(artifact, options.contract.inputs);
  return artifact;
};

const startsWithEntryNavigation = (
  trace: RecordedDiscoveryStep[],
  entryPoint: string,
): boolean => {
  const first = trace[0]?.action;
  if (first?.kind !== "navigate") return false;
  try {
    return (
      new URL(first.urlTemplate, entryPoint).href === new URL(entryPoint).href
    );
  } catch {
    return first.urlTemplate === entryPoint;
  }
};

export const saveCapability = async (
  capability: Capability,
  directory: string,
): Promise<string> => {
  await mkdir(directory, { recursive: true });
  const filename = `${capability.id.replaceAll(".", "-")}.v${capability.version}.json`;
  const artifactPath = path.join(directory, filename);
  await writeFile(artifactPath, `${JSON.stringify(capability, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return artifactPath;
};

const inferParameters = (
  inputs: Record<string, unknown>,
  hints: DiscoveryContract["inputHints"],
): Record<string, ParameterDefinition> =>
  Object.fromEntries(
    Object.entries(inputs).map(([name, value]) => {
      const hint = hints?.[name];
      const inferredType =
        typeof value === "boolean"
          ? "boolean"
          : typeof value === "number" && Number.isInteger(value)
            ? "integer"
            : "string";
      const sensitive = /member|account|ssn|password|token|secret/i.test(name);
      const memberPattern = /member.*id|member.*number/i.test(name)
        ? "^\\d{5}$"
        : undefined;
      const definition = {
        type: hint?.type ?? inferredType,
        description:
          hint?.description ??
          `Invocation value for ${name.replaceAll("_", " ")}.`,
        required: hint?.required ?? true,
        sensitive: hint?.sensitive ?? sensitive,
        ...(hint?.pattern || memberPattern
          ? { pattern: hint?.pattern ?? memberPattern }
          : {}),
        ...(hint?.minimum !== undefined ? { minimum: hint.minimum } : {}),
        ...(hint?.maximum !== undefined ? { maximum: hint.maximum } : {}),
        ...(hint?.exampleRedacted
          ? { exampleRedacted: hint.exampleRedacted }
          : {}),
      } satisfies ParameterDefinition;
      return [name, definition];
    }),
  );

const canonicalUrlPattern = (
  url: string,
  inputs: Record<string, unknown>,
): string => {
  const markers = new Map<string, string>();
  let canonical = url;
  let markerIndex = 0;
  for (const value of Object.values(inputs)) {
    const raw = String(value);
    const marker = `__INPUT_${markerIndex++}__`;
    if (canonical.includes(raw)) {
      canonical = canonical.replaceAll(raw, marker);
      markers.set(marker, "[^/?#]+");
    }
    const encoded = encodeURIComponent(raw);
    if (canonical.includes(encoded)) {
      canonical = canonical.replaceAll(encoded, marker);
      markers.set(marker, "[^/?#]+");
    }
  }

  let pattern = escapeRegex(canonical);
  for (const [marker, replacement] of markers) {
    pattern = pattern.replaceAll(escapeRegex(marker), replacement);
  }
  return `^${pattern}$`;
};

const assertNoRuntimeValues = (
  artifact: Capability,
  inputs: Record<string, unknown>,
): void => {
  const serialized = JSON.stringify(artifact);
  for (const value of Object.values(inputs)) {
    const raw = String(value);
    if (raw.length >= 3 && serialized.includes(raw)) {
      throw new Error("Compiled artifact still contains a runtime input value");
    }
  }
};

const conciseDescription = (recorded: RecordedDiscoveryStep): string => {
  const target =
    "target" in recorded.action
      ? recorded.action.target.description
      : "the application";
  return (
    `${recorded.action.kind} ${target}`.slice(0, 1).toUpperCase() +
    `${recorded.action.kind} ${target}`.slice(1)
  );
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
