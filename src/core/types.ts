import type {
  CapabilityAction,
  Condition,
  LocatorStrategy,
} from "../schemas/capability.js";

export type RunMode = "discovery" | "replay";

export type SurfaceObservation = {
  url: string;
  title: string;
  accessibilityTree: string;
  visibleText: string;
  viewport: { width: number; height: number };
  screenshotPath?: string;
};

export type ExecutedAction = {
  strategy?: LocatorStrategy;
  learnedStrategies?: LocatorStrategy[];
  output?: unknown;
  urlBefore: string;
  urlAfter: string;
};

export type InterventionContext = {
  runId: string;
  capabilityId?: string;
  goal: string;
  stepId?: string;
  reason: string;
  requestedAction: string;
  currentUrl: string;
  screenshotPath?: string;
};

export type InterventionResolution = {
  disposition: "approve_once" | "human_completed" | "declined";
  operator: string;
  note?: string;
};

export interface InterventionHandler {
  request(context: InterventionContext): Promise<InterventionResolution>;
}

export interface SurfaceAdapter {
  readonly kind: "web" | "legacy_web" | "desktop";
  start(entryPoint: string): Promise<void>;
  observe(screenshotPath?: string): Promise<SurfaceObservation>;
  execute(
    action: CapabilityAction,
    inputs: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<ExecutedAction>;
  check(condition: Condition, timeoutMs?: number): Promise<boolean>;
  currentUrl(): string;
  takeScreenshot(path: string): Promise<void>;
  close(): Promise<void>;
}
