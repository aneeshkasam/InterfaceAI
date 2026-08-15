import { createHash } from "node:crypto";
import path from "node:path";
import {
  actionSchema,
  type CapabilityAction,
  type CapabilityStep,
} from "../schemas/capability.js";
import type { FailureCategory, RunResult } from "../schemas/run.js";
import { AutomationError, toAutomationError } from "../core/errors.js";
import type { EvidenceLogger } from "../core/evidence.js";
import type { PolicyEngine } from "../core/policy.js";
import { renderActionTemplates } from "../core/template.js";
import type { InterventionHandler, SurfaceAdapter } from "../core/types.js";
import {
  compileCapability,
  saveCapability,
  type DiscoveryContract,
  type RecordedDiscoveryStep,
} from "../discovery/compiler.js";
import type { DecisionModel } from "../discovery/model.js";
import type { ApplicationProfile } from "../discovery/profile-types.js";
import { hardenRecordedAction } from "../discovery/locator-learning.js";

type DiscoveryOptions = {
  runId: string;
  goal: string;
  target: string;
  contract: DiscoveryContract;
  profile: ApplicationProfile;
  model: DecisionModel;
  surface: SurfaceAdapter;
  policy: PolicyEngine;
  evidence: EvidenceLogger;
  artifactDirectory: string;
  intervention?: InterventionHandler;
};

export class DiscoveryEngine {
  readonly #options: DiscoveryOptions;
  readonly #startedAt = new Date();
  readonly #trace: RecordedDiscoveryStep[] = [];
  readonly #outputs: Record<string, unknown> = {};
  readonly #priorActions: Array<{ action: string; result: string }> = [];
  #lastScreenshotPath: string | undefined;

  constructor(options: DiscoveryOptions) {
    this.#options = options;
  }

  async run(): Promise<RunResult> {
    const { evidence, policy, surface } = this.#options;
    await evidence.event("run_started", {
      goal: this.#options.goal,
      target: this.#options.target,
      inputs: this.#options.contract.inputs,
      outputContract: this.#options.contract.outputs,
      modelDriven: true,
    });

    try {
      const locationDecision = policy.evaluateLocation(this.#options.target);
      if (locationDecision.decision !== "allow") {
        throw new AutomationError({
          category: "policy_blocked",
          message: locationDecision.reason,
        });
      }
      await surface.start(this.#options.target);

      let feedback: string | undefined;
      for (
        let iteration = 1;
        iteration <= policy.policy.maxSteps;
        iteration += 1
      ) {
        this.assertRunWithinLimits();
        const screenshotPath = evidence.screenshotPath(
          `discovery-step-${iteration}`,
        );
        const observation = await surface.observe(screenshotPath);
        this.#lastScreenshotPath = screenshotPath;
        await evidence.event("observation", {
          iteration,
          url: observation.url,
          title: observation.title,
          accessibilityHash: createHash("sha256")
            .update(observation.accessibilityTree)
            .digest("hex"),
          visibleTextLength: observation.visibleText.length,
          screenshotPath: evidence.referencePath(screenshotPath),
        });

        const businessOutcome = await this.detectBusinessOutcome();
        if (businessOutcome) {
          return this.businessOutcome(
            businessOutcome.code,
            businessOutcome.description,
          );
        }

        const decision = await this.#options.model.decide({
          goal: this.#options.goal,
          inputs: this.#options.contract.inputs,
          requiredOutputs: Object.fromEntries(
            Object.entries(this.#options.contract.outputs).map(
              ([name, output]) => [
                name,
                `${output.type}: ${output.description}`,
              ],
            ),
          ),
          observation,
          priorActions: this.#priorActions,
          ...(feedback ? { feedback } : {}),
        });
        feedback = undefined;
        await evidence.event("model_decision", { iteration, decision });

        if (decision.kind === "complete") {
          const missingOutputs = Object.keys(
            this.#options.contract.outputs,
          ).filter((name) => !(name in this.#outputs));
          if (missingOutputs.length > 0) {
            feedback = `Completion rejected: extract required output(s) ${missingOutputs.join(", ")} before completing.`;
            this.#priorActions.push({ action: "complete", result: feedback });
            continue;
          }

          if (this.#trace.length === 0) {
            feedback = "Completion rejected: no UI actions were performed.";
            this.#priorActions.push({ action: "complete", result: feedback });
            continue;
          }

          const capability = compileCapability({
            contract: this.#options.contract,
            profile: this.#options.profile,
            trace: this.#trace,
            entryPoint: this.#options.target,
            finalObservation: observation,
            runId: this.#options.runId,
          });

          const checkpointPassed = await Promise.all(
            capability.checkpoint.map((condition) => surface.check(condition)),
          );
          if (checkpointPassed.some((passed) => !passed)) {
            return this.failure({
              category: "checkpoint_failed",
              message:
                "The compiled final checkpoint did not match the live discovery session",
              expected: JSON.stringify(capability.checkpoint),
              observed: observation.url,
            });
          }

          const artifactPath = await saveCapability(
            capability,
            this.#options.artifactDirectory,
          );
          const evidenceArtifactPath = await saveCapability(
            capability,
            evidence.runDirectory,
          );
          const result: RunResult = {
            status: "success",
            runId: this.#options.runId,
            capabilityId: capability.id,
            mode: "discovery",
            outputs: this.typedOutputs(),
            artifactPath: evidence.referencePath(artifactPath),
            startedAt: this.#startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            evidence: [
              this.logReference(),
              {
                kind: "artifact",
                path: evidence.referencePath(evidenceArtifactPath),
                redacted: true,
              },
              {
                kind: "screenshot",
                path: evidence.referencePath(screenshotPath),
                redacted: false,
              },
            ],
          };
          await evidence.event("checkpoint", {
            passed: true,
            artifactPath: evidence.referencePath(artifactPath),
            summary: decision.summary,
          });
          await this.complete(result);
          return result;
        }

        if (decision.kind === "escalate") {
          const resolution = await this.intervene({
            reason: decision.reasoning,
            requestedAction: decision.requestedAction,
          });
          if (!resolution || resolution.disposition === "declined") {
            return this.failure({
              category: "human_declined",
              message:
                "Discovery could not continue without human intervention",
              recoverable: true,
            });
          }
          this.#priorActions.push({
            action: "human intervention",
            result: resolution.note ?? resolution.disposition,
          });
          continue;
        }

        const action = actionSchema.parse(decision.action);
        const resolvedAction = renderActionTemplates(
          action,
          this.#options.contract.inputs,
        );
        const effectiveRisk = policy.classifyAction(resolvedAction);
        const policyDecision = policy.evaluateDiscoveredAction(
          resolvedAction,
          surface.currentUrl(),
        );
        await evidence.event("policy_decision", {
          ...policyDecision,
          declaredRisk: decision.risk,
          effectiveRisk,
          action: action.kind,
        });

        if (policyDecision.decision === "block") {
          return this.failure({
            category: "policy_blocked",
            message: policyDecision.reason,
            recoverable: false,
          });
        }

        let humanCompleted = false;
        if (policyDecision.decision === "require_human") {
          const resolution = await this.intervene({
            reason: policyDecision.reason,
            requestedAction: `Review '${action.kind}' on ${"target" in action ? action.target.description : "the application"}.`,
          });
          if (!resolution || resolution.disposition === "declined") {
            return this.failure({
              category: "human_declined",
              message: "The operator declined a policy-gated discovery action",
              recoverable: false,
            });
          }
          humanCompleted = resolution.disposition === "human_completed";
        }

        let recordedAction = action;
        if (!humanCompleted) {
          await evidence.event("action_started", {
            iteration,
            action,
            reasoning: decision.reasoning,
          });
          const executed = await surface.execute(
            action,
            this.#options.contract.inputs,
            10_000,
          );
          const postLocationDecision = policy.evaluateLocation(
            executed.urlAfter,
          );
          if (postLocationDecision.decision !== "allow") {
            throw new AutomationError({
              category: "policy_blocked",
              message: `Discovery action left the allowlist: ${postLocationDecision.reason}`,
            });
          }
          if (action.kind === "extract") {
            this.#outputs[action.output] = executed.output;
          }
          recordedAction = hardenRecordedAction(
            action,
            executed.learnedStrategies,
          );
          await evidence.event("action_completed", {
            action: action.kind,
            locatorStrategy: executed.strategy,
            learnedStrategies: executed.learnedStrategies,
            urlBefore: executed.urlBefore,
            urlAfter: executed.urlAfter,
            ...(executed.output !== undefined && action.kind === "extract"
              ? { extracted: { [action.output]: executed.output } }
              : {}),
          });
        } else {
          await evidence.event("action_completed", {
            action: action.kind,
            performedBy: "human",
          });
        }

        this.#trace.push({
          action: recordedAction,
          risk: effectiveRisk,
          reasoning: decision.reasoning,
        });
        this.#priorActions.push({
          action: JSON.stringify(action),
          result: "completed",
        });
      }

      return this.failure({
        category: "max_steps",
        message: `Discovery exceeded the maximum of ${policy.policy.maxSteps} model decisions`,
        recoverable: true,
      });
    } catch (error) {
      const automationError = toAutomationError(error);
      await evidence.event("action_failed", {
        category: automationError.category,
        message: automationError.message,
      });
      return this.failure({
        category: automationError.category,
        message: automationError.message,
        recoverable: automationError.recoverable,
        ...(automationError.expected
          ? { expected: automationError.expected }
          : {}),
        ...(automationError.observed
          ? { observed: automationError.observed }
          : {}),
      });
    }
  }

  private async detectBusinessOutcome() {
    for (const outcome of this.#options.profile.businessOutcomes) {
      const matches = await Promise.all(
        outcome.when.map((condition) => this.#options.surface.check(condition)),
      );
      if (matches.every(Boolean)) {
        return outcome;
      }
    }
    return undefined;
  }

  private async intervene(options: {
    reason: string;
    requestedAction: string;
  }) {
    if (!this.#options.intervention) {
      return undefined;
    }
    const screenshotPath =
      this.#options.evidence.screenshotPath("intervention");
    await this.#options.surface.takeScreenshot(screenshotPath);
    await this.#options.evidence.event("intervention", {
      status: "requested",
      reason: options.reason,
      screenshotPath: this.#options.evidence.referencePath(screenshotPath),
    });
    return this.#options.intervention.request({
      runId: this.#options.runId,
      capabilityId: this.#options.contract.id,
      goal: this.#options.goal,
      reason: options.reason,
      requestedAction: options.requestedAction,
      currentUrl: this.#options.surface.currentUrl(),
      screenshotPath,
    });
  }

  private typedOutputs(): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(this.#outputs).map(([name, value]) => {
        const definition = this.#options.contract.outputs[name];
        return definition?.type === "money"
          ? [name, { amount: value, currency: definition.currency ?? "USD" }]
          : [name, value];
      }),
    );
  }

  private async businessOutcome(
    code: string,
    message: string,
  ): Promise<RunResult> {
    const result: RunResult = {
      status: "business_outcome",
      runId: this.#options.runId,
      capabilityId: this.#options.contract.id,
      mode: "discovery",
      code,
      message,
      outputs: {},
      startedAt: this.#startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      evidence: [
        this.logReference(),
        ...(this.#lastScreenshotPath
          ? [
              {
                kind: "screenshot" as const,
                path: this.#options.evidence.referencePath(
                  this.#lastScreenshotPath,
                ),
                redacted: false,
              },
            ]
          : []),
      ],
    };
    await this.complete(result);
    return result;
  }

  private async failure(options: {
    category: FailureCategory;
    message: string;
    expected?: string;
    observed?: string;
    recoverable?: boolean;
  }): Promise<RunResult> {
    let screenshotPath = this.#lastScreenshotPath;
    try {
      screenshotPath ??= this.#options.evidence.screenshotPath("failure");
      await this.#options.surface.takeScreenshot(screenshotPath);
    } catch {
      screenshotPath = undefined;
    }

    const result: RunResult = {
      status: "failure",
      runId: this.#options.runId,
      capabilityId: this.#options.contract.id,
      mode: "discovery",
      category: options.category,
      message: options.message,
      ...(options.expected ? { expected: options.expected } : {}),
      ...(options.observed ? { observed: options.observed } : {}),
      recoverable: options.recoverable ?? false,
      startedAt: this.#startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      evidence: [
        this.logReference(),
        ...(screenshotPath
          ? [
              {
                kind: "screenshot" as const,
                path: this.#options.evidence.referencePath(screenshotPath),
                redacted: false,
              },
            ]
          : []),
      ],
    };
    await this.complete(result);
    return result;
  }

  private async complete(result: RunResult): Promise<void> {
    await this.#options.evidence.event("run_completed", result);
    await this.#options.evidence.writeJson("result.json", result);
  }

  private assertRunWithinLimits(): void {
    if (
      Date.now() - this.#startedAt.getTime() >
      this.#options.policy.policy.runTimeoutMs
    ) {
      throw new AutomationError({
        category: "timeout",
        message: "Discovery exceeded the configured run timeout",
        recoverable: true,
      });
    }
  }

  private logReference() {
    return {
      kind: "log" as const,
      path: this.#options.evidence.referencePath(
        this.#options.evidence.logPath,
      ),
      redacted: true,
    };
  }
}
