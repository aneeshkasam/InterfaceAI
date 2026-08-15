import type { FailureCategory } from "../schemas/run.js";

export class AutomationError extends Error {
  readonly category: FailureCategory;
  readonly recoverable: boolean;
  readonly expected: string | undefined;
  readonly observed: string | undefined;
  readonly cause: unknown;

  constructor(options: {
    category: FailureCategory;
    message: string;
    recoverable?: boolean;
    expected?: string;
    observed?: string;
    cause?: unknown;
  }) {
    super(options.message);
    this.name = "AutomationError";
    this.category = options.category;
    this.recoverable = options.recoverable ?? false;
    this.expected = options.expected;
    this.observed = options.observed;
    this.cause = options.cause;
  }
}

export const toAutomationError = (error: unknown): AutomationError => {
  if (error instanceof AutomationError) {
    return error;
  }

  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();

  if (normalized.includes("timeout")) {
    return new AutomationError({
      category: "timeout",
      message,
      recoverable: true,
      cause: error,
    });
  }

  return new AutomationError({
    category: "internal_error",
    message,
    cause: error,
  });
};
