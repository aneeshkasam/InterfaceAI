import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "playwright";
import type {
  CapabilityAction,
  Condition,
  LocatorStrategy,
  Target,
} from "../schemas/capability.js";
import { AutomationError } from "../core/errors.js";
import { renderTemplate } from "../core/template.js";
import type {
  ExecutedAction,
  SurfaceAdapter,
  SurfaceObservation,
} from "../core/types.js";

type ResolvedTarget =
  | { kind: "locator"; locator: Locator; strategy: LocatorStrategy }
  | {
      kind: "coordinates";
      x: number;
      y: number;
      strategy: LocatorStrategy;
    };

export class PlaywrightSurface implements SurfaceAdapter {
  readonly kind = "legacy_web" as const;
  readonly #headless: boolean;
  #browser: Browser | undefined;
  #context: BrowserContext | undefined;
  #page: Page | undefined;

  constructor(options: { headless: boolean }) {
    this.#headless = options.headless;
  }

  get page(): Page {
    if (!this.#page) {
      throw new AutomationError({
        category: "internal_error",
        message: "Browser surface has not been started",
      });
    }
    return this.#page;
  }

  async start(entryPoint: string): Promise<void> {
    this.#browser = await chromium.launch({ headless: this.#headless });
    this.#context = await this.#browser.newContext({
      baseURL: new URL(entryPoint).origin,
      viewport: { width: 1365, height: 820 },
      locale: "en-US",
      timezoneId: "America/New_York",
    });
    this.#page = await this.#context.newPage();
    await this.page.goto(entryPoint, { waitUntil: "domcontentloaded" });
  }

  async observe(screenshotPath?: string): Promise<SurfaceObservation> {
    if (screenshotPath) {
      await this.takeScreenshot(screenshotPath);
    }

    const viewport = this.page.viewportSize() ?? { width: 1365, height: 820 };
    const body = this.page.locator("body");
    const accessibilityTree = await body.ariaSnapshot({ timeout: 5_000 });
    const visibleText = (await body.innerText({ timeout: 5_000 })).slice(
      0,
      16_000,
    );

    return {
      url: this.page.url(),
      title: await this.page.title(),
      accessibilityTree,
      visibleText,
      viewport,
      ...(screenshotPath ? { screenshotPath } : {}),
    };
  }

  async execute(
    action: CapabilityAction,
    inputs: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<ExecutedAction> {
    const urlBefore = this.page.url();
    let strategy: LocatorStrategy | undefined;
    let learnedStrategies: LocatorStrategy[] | undefined;
    let output: unknown;

    switch (action.kind) {
      case "navigate": {
        const destination = renderTemplate(action.urlTemplate, inputs);
        await this.page.goto(destination, {
          waitUntil: "domcontentloaded",
          timeout: timeoutMs,
        });
        break;
      }
      case "click": {
        const resolved = await this.resolveTarget(action.target, timeoutMs);
        strategy = resolved.strategy;
        if (resolved.kind === "locator") {
          learnedStrategies = await this.deriveStableStrategies(
            resolved.locator,
          );
        }
        if (resolved.kind === "locator") {
          await resolved.locator.click({ timeout: timeoutMs });
        } else {
          await this.page.mouse.click(resolved.x, resolved.y);
        }
        break;
      }
      case "fill": {
        const resolved = await this.resolveTarget(action.target, timeoutMs);
        strategy = resolved.strategy;
        if (resolved.kind === "locator") {
          learnedStrategies = await this.deriveStableStrategies(
            resolved.locator,
          );
        }
        const value = renderTemplate(action.valueTemplate, inputs);
        if (resolved.kind === "locator") {
          await resolved.locator.fill(value, { timeout: timeoutMs });
        } else {
          await this.page.mouse.click(resolved.x, resolved.y);
          await this.page.keyboard.press("ControlOrMeta+A");
          await this.page.keyboard.type(value);
        }
        break;
      }
      case "select": {
        const resolved = await this.resolveTarget(action.target, timeoutMs);
        strategy = resolved.strategy;
        if (resolved.kind !== "locator") {
          throw unsupportedCoordinateAction("select");
        }
        learnedStrategies = await this.deriveStableStrategies(resolved.locator);
        await resolved.locator.selectOption(
          renderTemplate(action.valueTemplate, inputs),
          {
            timeout: timeoutMs,
          },
        );
        break;
      }
      case "wait": {
        await this.waitForCondition(action.condition, action.timeoutMs);
        break;
      }
      case "extract": {
        const resolved = await this.resolveTarget(action.target, timeoutMs);
        strategy = resolved.strategy;
        if (resolved.kind !== "locator") {
          throw unsupportedCoordinateAction("extract");
        }
        learnedStrategies = await this.deriveStableStrategies(resolved.locator);
        const raw = (
          await resolved.locator.innerText({ timeout: timeoutMs })
        ).trim();
        output = transformExtractedValue(raw, action.transform);
        break;
      }
    }

    return {
      ...(strategy ? { strategy } : {}),
      ...(learnedStrategies && learnedStrategies.length > 0
        ? { learnedStrategies }
        : {}),
      ...(output !== undefined ? { output } : {}),
      urlBefore,
      urlAfter: this.page.url(),
    };
  }

  async check(condition: Condition, timeoutMs = 750): Promise<boolean> {
    try {
      switch (condition.kind) {
        case "url":
          return new RegExp(condition.pattern).test(this.page.url());
        case "title":
          return new RegExp(condition.pattern, "i").test(
            await this.page.title(),
          );
        case "visible": {
          const resolved = await this.resolveTarget(
            condition.target,
            timeoutMs,
          );
          return resolved.kind === "locator"
            ? resolved.locator.isVisible({ timeout: timeoutMs })
            : true;
        }
        case "hidden": {
          try {
            const resolved = await this.resolveTarget(
              condition.target,
              timeoutMs,
            );
            return resolved.kind === "locator"
              ? resolved.locator.isHidden({ timeout: timeoutMs })
              : false;
          } catch (error) {
            if (
              error instanceof AutomationError &&
              error.category === "target_not_found"
            ) {
              return true;
            }
            throw error;
          }
        }
        case "text": {
          const resolved = await this.resolveTarget(
            condition.target,
            timeoutMs,
          );
          if (resolved.kind !== "locator") {
            return false;
          }
          const text = await resolved.locator.innerText({ timeout: timeoutMs });
          return new RegExp(condition.pattern, "i").test(text);
        }
      }
    } catch (error) {
      if (
        error instanceof AutomationError &&
        ["target_not_found", "timeout"].includes(error.category)
      ) {
        return false;
      }
      return false;
    }
  }

  currentUrl(): string {
    return this.page.url();
  }

  async takeScreenshot(screenshotPath: string): Promise<void> {
    await this.page.screenshot({ path: screenshotPath, fullPage: true });
  }

  async close(): Promise<void> {
    await this.#context?.close();
    await this.#browser?.close();
    this.#page = undefined;
    this.#context = undefined;
    this.#browser = undefined;
  }

  private async resolveTarget(
    target: Target,
    timeoutMs: number,
  ): Promise<ResolvedTarget> {
    const failures: string[] = [];

    for (const candidate of target.strategies) {
      if (candidate.kind === "coordinates") {
        const viewport = this.page.viewportSize();
        if (!viewport) {
          failures.push("coordinates: viewport unavailable");
          continue;
        }
        return {
          kind: "coordinates",
          x: (candidate.x / candidate.referenceWidth) * viewport.width,
          y: (candidate.y / candidate.referenceHeight) * viewport.height,
          strategy: candidate,
        };
      }

      const locator = this.locatorFor(candidate);
      const count = await locator.count();
      if (count === 0) {
        failures.push(`${candidate.kind}: no matches`);
        continue;
      }
      if (target.requireUnique && count !== 1) {
        failures.push(`${candidate.kind}: ${count} matches`);
        continue;
      }

      const selected = locator.first();
      if (
        !(await selected.isVisible({ timeout: Math.min(timeoutMs, 1_000) }))
      ) {
        failures.push(`${candidate.kind}: match not visible`);
        continue;
      }

      return { kind: "locator", locator: selected, strategy: candidate };
    }

    const ambiguous = failures.some((failure) =>
      /: [2-9]\d* matches$/.test(failure),
    );
    throw new AutomationError({
      category: ambiguous ? "ambiguous_target" : "target_not_found",
      message: `Could not resolve target: ${target.description}`,
      recoverable: true,
      expected: target.description,
      observed: failures.join("; "),
    });
  }

  private locatorFor(
    strategy: Exclude<LocatorStrategy, { kind: "coordinates" }>,
  ): Locator {
    switch (strategy.kind) {
      case "accessible":
        return this.page.getByRole(strategy.role, {
          name: strategy.name,
          exact: strategy.exact,
        });
      case "label":
        return this.page.getByLabel(strategy.text, { exact: strategy.exact });
      case "text":
        return this.page.getByText(strategy.text, { exact: strategy.exact });
      case "css":
        return this.page.locator(strategy.selector);
    }
  }

  private async deriveStableStrategies(
    locator: Locator,
  ): Promise<LocatorStrategy[]> {
    const attributes = await locator.evaluate((element) => ({
      tag: element.tagName.toLowerCase(),
      id: element.getAttribute("id"),
      name: element.getAttribute("name"),
      dataField: element.getAttribute("data-field"),
      type: element.getAttribute("type"),
    }));
    const candidates: string[] = [];

    if (attributes.dataField) {
      candidates.push(
        `[data-field="${escapeCssAttribute(attributes.dataField)}"]`,
      );
    }
    if (attributes.id) {
      candidates.push(`[id="${escapeCssAttribute(attributes.id)}"]`);
    }
    if (attributes.name) {
      candidates.push(
        `${attributes.tag}[name="${escapeCssAttribute(attributes.name)}"]`,
      );
    }
    if (attributes.type) {
      candidates.push(
        `${attributes.tag}[type="${escapeCssAttribute(attributes.type)}"]`,
      );
    }

    const strategies: LocatorStrategy[] = [];
    for (const selector of candidates) {
      if ((await this.page.locator(selector).count()) === 1) {
        strategies.push({ kind: "css", selector });
      }
    }
    return strategies;
  }

  private async waitForCondition(
    condition: Condition,
    timeoutMs: number,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.check(condition, 500)) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new AutomationError({
      category: "timeout",
      message: `Condition was not met within ${timeoutMs}ms`,
      recoverable: true,
      expected: JSON.stringify(condition),
      observed: `URL ${this.page.url()}`,
    });
  }
}

const transformExtractedValue = (
  raw: string,
  transform: "text" | "trim" | "money" | "integer",
): unknown => {
  switch (transform) {
    case "text":
      return raw;
    case "trim":
      return raw.trim();
    case "money": {
      const normalized = raw.replace(/[^0-9.-]/g, "");
      if (!/^-?\d+(?:\.\d{1,2})?$/.test(normalized)) {
        throw new AutomationError({
          category: "app_error",
          message: "Extracted value is not valid money",
          expected: "currency-formatted amount",
          observed: raw,
        });
      }
      return normalized;
    }
    case "integer": {
      const parsed = Number.parseInt(raw.replace(/[^0-9-]/g, ""), 10);
      if (!Number.isInteger(parsed)) {
        throw new AutomationError({
          category: "app_error",
          message: "Extracted value is not an integer",
          observed: raw,
        });
      }
      return parsed;
    }
  }
};

const unsupportedCoordinateAction = (action: string) =>
  new AutomationError({
    category: "policy_blocked",
    message: `Coordinate targets do not support ${action}; use a semantic target`,
  });

const escapeCssAttribute = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
