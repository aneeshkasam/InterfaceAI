import type {
  Capability,
  CapabilityAction,
  Condition,
} from "../schemas/capability.js";
import type { FailureCategory, RunResult } from "../schemas/run.js";
import { AutomationError, toAutomationError } from "../core/errors.js";
import type { EvidenceLogger } from "../core/evidence.js";
import { validateInputs } from "../core/inputs.js";
import type { PolicyEngine } from "../core/policy.js";
import { renderActionTemplates } from "../core/template.js";
import type { InterventionHandler, SurfaceAdapter } from "../core/types.js";

type ReplayOptions = {
  runId: string;
  capability: Capability;
  inputs: Record<string, unknown>;
  entryPoint: string;
  surface: SurfaceAdapter;
  policy: PolicyEngine;
  evidence: EvidenceLogger;
  intervention?: InterventionHandler;
};

export class ReplayEngine {
  readonly #options: ReplayOptions;
  readonly #startedAt = new Date();
  readonly #outputs: Record<string, unknown> = {};

  constructor(options: ReplayOptions) {
    this.#options = options;
  }

  async run(): Promise<RunResult> {
    const { capability, evidence, policy, surface } = this.#options;

    await evidence.event("run_started", {
      capabilityId: capability.id,
      capabilityVersion: capability.version,
      artifactStatus: capability.status,
      inputs: this.#options.inputs,
    });

    try {
      const inputs = validateInputs(capability, this.#options.inputs);
      const entryDecision = policy.evaluateLocation(this.#options.entryPoint);
      if (entryDecision.decision !== "allow") {
        throw new AutomationError({
          category: "policy_blocked",
          message: entryDecision.reason,
        });
      }

      await surface.start(this.#options.entryPoint);

      let recoveryRestarts = 0;
      stepsLoop: for (
        let stepIndex = 0;
        stepIndex < capability.steps.length;
        stepIndex += 1
      ) {
        const step = capability.steps[stepIndex];
        if (!step) {
          throw new AutomationError({
            category: "internal_error",
            message: `Missing capability step at index ${stepIndex}`,
          });
        }
        this.assertRunWithinLimits();

        if (!(await this.checkAll(step.preconditions))) {
          return this.failure({
            category: "checkpoint_failed",
            message: `Precondition failed before step: ${step.description}`,
            stepId: step.id,
            expected: JSON.stringify(step.preconditions),
            observed: surface.currentUrl(),
          });
        }

        const resolvedAction = renderActionTemplates(step.action, inputs);
        const policyDecision = policy.evaluate(
          resolvedAction,
          step.risk,
          surface.currentUrl(),
        );
        await evidence.event(
          "policy_decision",
          { ...policyDecision, risk: step.risk, action: step.action.kind },
          step.id,
        );

        if (policyDecision.decision === "block") {
          return this.failure({
            category: "policy_blocked",
            message: policyDecision.reason,
            stepId: step.id,
          });
        }

        let humanCompleted = false;
        if (policyDecision.decision === "require_human") {
          const resolution = await this.intervene({
            reason: policyDecision.reason,
            requestedAction: `Review step '${step.description}' and either complete it manually or approve one automated execution.`,
            stepId: step.id,
          });
          if (!resolution || resolution.disposition === "declined") {
            return this.failure({
              category: "human_declined",
              message: "A human operator declined the requested action",
              stepId: step.id,
            });
          }
          humanCompleted = resolution.disposition === "human_completed";
        }

        if (!humanCompleted) {
          const actionError = await this.executeWithRetry(step, inputs);
          if (actionError) {
            return this.failure({ ...actionError, stepId: step.id });
          }
        }

        const businessOutcome = await this.detectBusinessOutcome();
        if (businessOutcome) {
          const result: RunResult = {
            status: "business_outcome",
            runId: this.#options.runId,
            capabilityId: capability.id,
            mode: "replay",
            code: businessOutcome.code,
            message: businessOutcome.description,
            outputs: {},
            startedAt: this.#startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            evidence: [this.logReference()],
          };
          await evidence.event(
            "business_outcome",
            {
              code: businessOutcome.code,
              description: businessOutcome.description,
            },
            step.id,
          );
          await this.complete(result);
          return result;
        }

        const runtimeFailure = await this.detectRuntimeFailure();
        if (runtimeFailure) {
          if (
            ["session_expired", "unexpected_dialog"].includes(
              runtimeFailure.category,
            ) &&
            this.#options.intervention
          ) {
            const resolution = await this.intervene({
              reason: runtimeFailure.message,
              requestedAction:
                "Resolve the visible condition in the live session, then return control.",
              stepId: step.id,
            });
            if (!resolution || resolution.disposition === "declined") {
              return this.failure({
                category: "human_declined",
                message: "The operator did not resolve the runtime condition",
                stepId: step.id,
              });
            }
            if (runtimeFailure.category === "session_expired") {
              if (recoveryRestarts >= 1) {
                return this.failure({
                  category: "session_expired",
                  message:
                    "The session expired again after one human-assisted recovery",
                  stepId: step.id,
                  recoverable: false,
                });
              }
              recoveryRestarts += 1;
              for (const outputName of Object.keys(this.#outputs)) {
                delete this.#outputs[outputName];
              }
              await evidence.event(
                "retry",
                {
                  reason:
                    "Human restored the session; replaying from the first safe boundary",
                  restart: recoveryRestarts,
                },
                step.id,
              );
              stepIndex = -1;
              continue stepsLoop;
            }
          } else {
            return this.failure({ ...runtimeFailure, stepId: step.id });
          }
        }

        if (!(await this.checkAll(step.postconditions))) {
          return this.failure({
            category: "checkpoint_failed",
            message: `Postcondition failed after step: ${step.description}`,
            stepId: step.id,
            expected: JSON.stringify(step.postconditions),
            observed: surface.currentUrl(),
          });
        }
      }

      if (!(await this.checkAll(capability.checkpoint))) {
        return this.failure({
          category: "checkpoint_failed",
          message: "The capability's final checkpoint was not satisfied",
          expected: JSON.stringify(capability.checkpoint),
          observed: surface.currentUrl(),
        });
      }

      const result: RunResult = {
        status: "success",
        runId: this.#options.runId,
        capabilityId: capability.id,
        mode: "replay",
        outputs: this.typedOutputs(),
        startedAt: this.#startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        evidence: [this.logReference()],
      };
      await evidence.event("checkpoint", { passed: true });
      await this.complete(result);
      return result;
    } catch (error) {
      const automationError = toAutomationError(error);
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

  private async executeWithRetry(
    step: Capability["steps"][number],
    inputs: Record<string, unknown>,
  ): Promise<FailureOptions | undefined> {
    let finalError: AutomationError | undefined;

    for (let attempt = 1; attempt <= step.retry.attempts; attempt += 1) {
      await this.#options.evidence.event(
        "action_started",
        { action: step.action, attempt },
        step.id,
      );

      try {
        const executed = await this.#options.surface.execute(
          step.action,
          inputs,
          step.timeoutMs,
        );
        const locationDecision = this.#options.policy.evaluateLocation(
          executed.urlAfter,
        );
        if (locationDecision.decision !== "allow") {
          throw new AutomationError({
            category: "policy_blocked",
            message: `Action left the allowlisted surface: ${locationDecision.reason}`,
          });
        }

        if (step.action.kind === "extract") {
          this.#outputs[step.action.output] = executed.output;
        }

        await this.#options.evidence.event(
          "action_completed",
          {
            action: step.action.kind,
            locatorStrategy: executed.strategy,
            urlBefore: executed.urlBefore,
            urlAfter: executed.urlAfter,
            ...(executed.output !== undefined && step.action.kind === "extract"
              ? { extracted: { [step.action.output]: executed.output } }
              : {}),
          },
          step.id,
        );
        return undefined;
      } catch (error) {
        finalError = toAutomationError(error);
        await this.#options.evidence.event(
          "action_failed",
          {
            category: finalError.category,
            message: finalError.message,
            attempt,
          },
          step.id,
        );

        const retryable =
          attempt < step.retry.attempts &&
          step.retry.retryOn.includes(finalError.category as never);
        if (!retryable) {
          break;
        }
        await this.#options.evidence.event(
          "retry",
          { attempt: attempt + 1, backoffMs: step.retry.backoffMs },
          step.id,
        );
        await new Promise((resolve) =>
          setTimeout(resolve, step.retry.backoffMs),
        );
      }
    }

    const error =
      finalError ??
      new AutomationError({
        category: "internal_error",
        message: "Action failed without an error",
      });
    return {
      category: error.category,
      message: error.message,
      recoverable: error.recoverable,
      ...(error.expected ? { expected: error.expected } : {}),
      ...(error.observed ? { observed: error.observed } : {}),
    };
  }

  private async detectBusinessOutcome() {
    for (const outcome of this.#options.capability.businessOutcomes) {
      if (await this.checkAll(outcome.when)) {
        return outcome;
      }
    }
    return undefined;
  }

  private async detectRuntimeFailure(): Promise<FailureOptions | undefined> {
    const observation = await this.#options.surface.observe();
    const text = observation.visibleText.toLowerCase();

    if (text.includes("session has expired")) {
      return {
        category: "session_expired",
        message: "The application session expired",
        recoverable: true,
        observed: observation.title,
      };
    }
    if (text.includes("human approval required")) {
      return {
        category: "unexpected_dialog",
        message: "A dialog requiring human judgment is visible",
        recoverable: true,
        observed: observation.title,
      };
    }
    if (text.includes("service temporarily unavailable")) {
      return {
        category: "transient_app_error",
        message: "The application reported a transient service error",
        recoverable: true,
        observed: observation.title,
      };
    }
    if (text.includes("validation error")) {
      return {
        category: "app_error",
        message: "The application rejected the submitted data",
        recoverable: false,
        observed: observation.title,
      };
    }
    return undefined;
  }

  private async checkAll(conditions: Condition[]): Promise<boolean> {
    for (const condition of conditions) {
      if (!(await this.#options.surface.check(condition))) {
        return false;
      }
    }
    return true;
  }

  private typedOutputs(): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(this.#outputs).map(([name, value]) => {
        const definition = this.#options.capability.outputs[name];
        if (definition?.type === "money") {
          return [
            name,
            { amount: value, currency: definition.currency ?? "USD" },
          ];
        }
        return [name, value];
      }),
    );
  }

  private async intervene(options: {
    reason: string;
    requestedAction: string;
    stepId?: string;
  }) {
    const handler = this.#options.intervention;
    if (!handler) {
      return undefined;
    }
    const screenshotPath =
      this.#options.evidence.screenshotPath("intervention");
    await this.#options.surface.takeScreenshot(screenshotPath);
    await this.#options.evidence.event(
      "intervention",
      {
        status: "requested",
        reason: options.reason,
        screenshotPath: this.#options.evidence.referencePath(screenshotPath),
      },
      options.stepId,
    );
    return handler.request({
      runId: this.#options.runId,
      capabilityId: this.#options.capability.id,
      goal: this.#options.capability.description,
      ...(options.stepId ? { stepId: options.stepId } : {}),
      reason: options.reason,
      requestedAction: options.requestedAction,
      currentUrl: this.#options.surface.currentUrl(),
      screenshotPath,
    });
  }

  private assertRunWithinLimits(): void {
    if (
      Date.now() - this.#startedAt.getTime() >
      this.#options.policy.policy.runTimeoutMs
    ) {
      throw new AutomationError({
        category: "timeout",
        message: "Replay exceeded the configured run timeout",
      });
    }
  }

  private async failure(options: FailureOptions): Promise<RunResult> {
    const evidence: Array<{
      kind: "screenshot" | "dom_snapshot" | "trace" | "log" | "artifact";
      path: string;
      redacted: boolean;
    }> = [this.logReference()];
    try {
      const screenshotPath = this.#options.evidence.screenshotPath("failure");
      await this.#options.surface.takeScreenshot(screenshotPath);
      evidence.push({
        kind: "screenshot" as const,
        path: this.#options.evidence.referencePath(screenshotPath),
        redacted: false,
      });
    } catch {
      // A startup or browser failure may make screenshots impossible.
    }

    const result: RunResult = {
      status: "failure",
      runId: this.#options.runId,
      capabilityId: this.#options.capability.id,
      mode: "replay",
      category: options.category,
      message: options.message,
      ...(options.stepId ? { stepId: options.stepId } : {}),
      ...(options.expected ? { expected: options.expected } : {}),
      ...(options.observed ? { observed: options.observed } : {}),
      recoverable: options.recoverable ?? false,
      startedAt: this.#startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      evidence,
    };
    await this.#options.evidence.event("run_completed", result);
    await this.#options.evidence.writeJson("result.json", result);
    return result;
  }

  private async complete(result: RunResult): Promise<void> {
    await this.#options.evidence.event("run_completed", result);
    await this.#options.evidence.writeJson("result.json", result);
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

type FailureOptions = {
  category: FailureCategory;
  message: string;
  stepId?: string;
  expected?: string;
  observed?: string;
  recoverable?: boolean;
};
