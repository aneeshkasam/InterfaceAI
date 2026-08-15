import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import type { EvidenceLogger } from "../core/evidence.js";
import type { PolicyEngine } from "../core/policy.js";
import type {
  InterventionContext,
  InterventionHandler,
  InterventionResolution,
} from "../core/types.js";
import {
  interventionRequestSchema,
  type InterventionRequest,
} from "../schemas/run.js";
import type { PlaywrightSurface } from "../surfaces/playwright-surface.js";

export class OperatorConsole implements InterventionHandler {
  readonly #surface: PlaywrightSurface;
  readonly #evidence: EvidenceLogger;
  readonly #policy: PolicyEngine;
  readonly #port: number;
  #server: Server | undefined;
  #request: InterventionRequest | undefined;
  #resolve: ((resolution: InterventionResolution) => void) | undefined;

  constructor(options: {
    surface: PlaywrightSurface;
    evidence: EvidenceLogger;
    policy: PolicyEngine;
    port: number;
  }) {
    this.#surface = options.surface;
    this.#evidence = options.evidence;
    this.#policy = options.policy;
    this.#port = options.port;
  }

  async request(context: InterventionContext): Promise<InterventionResolution> {
    if (
      this.#request &&
      ["pending", "claimed"].includes(this.#request.status)
    ) {
      throw new Error("An intervention request is already active");
    }
    await this.start();

    this.#request = interventionRequestSchema.parse({
      id: randomUUID(),
      runId: context.runId,
      ...(context.capabilityId ? { capabilityId: context.capabilityId } : {}),
      goal: context.goal,
      ...(context.stepId ? { stepId: context.stepId } : {}),
      reason: context.reason,
      requestedAction: context.requestedAction,
      currentUrl: context.currentUrl,
      ...(context.screenshotPath
        ? { screenshotPath: context.screenshotPath }
        : {}),
      status: "pending",
      controller: "none",
      requestedAt: new Date().toISOString(),
    });
    await this.persistRequest();
    await this.#evidence.event(
      "control_transfer",
      {
        from: "automation",
        to: "none",
        reason: context.reason,
        interventionId: this.#request.id,
      },
      context.stepId,
    );

    process.stdout.write(
      `\nAutomation paused. Open http://127.0.0.1:${this.#port} to claim the live session.\n`,
    );

    return new Promise<InterventionResolution>((resolve) => {
      this.#resolve = resolve;
    });
  }

  async start(): Promise<void> {
    if (this.#server) {
      return;
    }

    const app = express();
    app.disable("x-powered-by");
    app.use(express.urlencoded({ extended: false }));

    app.get("/", (_request, response) => {
      response.send(this.render());
    });

    app.get("/state", (_request, response) => {
      response.json(this.#request ?? { status: "idle", controller: "none" });
    });

    app.get("/screen.png", async (_request, response) => {
      if (!this.#request?.screenshotPath) {
        response.status(404).send("No active session screenshot");
        return;
      }
      await this.#surface.takeScreenshot(this.#request.screenshotPath);
      response.setHeader("Cache-Control", "no-store");
      response.sendFile(this.#request.screenshotPath);
    });

    app.post("/claim", async (request, response) => {
      if (!this.#request || this.#request.status !== "pending") {
        response.status(409).send("No pending intervention can be claimed");
        return;
      }
      const operator = cleanOperator(request.body.operator);
      this.#request.status = "claimed";
      this.#request.controller = "human";
      this.#request.claimedBy = operator;
      await this.persistRequest();
      await this.#evidence.event("control_transfer", {
        from: "none",
        to: "human",
        operator,
        interventionId: this.#request.id,
      });
      response.redirect("/");
    });

    app.post("/click", async (request, response) => {
      if (!this.humanControlsSession(response)) return;
      const x = Number(request.body.x);
      const y = Number(request.body.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
        response
          .status(400)
          .send("Valid non-negative x/y coordinates are required");
        return;
      }
      await this.#surface.page.mouse.click(x, y);
      await this.recordManualAction("click", { x, y });
      await this.enforceLocationAfterManualAction();
      response.status(204).end();
    });

    app.post("/fill", async (request, response) => {
      if (!this.humanControlsSession(response)) return;
      const selector =
        typeof request.body.selector === "string"
          ? request.body.selector.trim()
          : "";
      const value =
        typeof request.body.value === "string" ? request.body.value : "";
      if (!selector) {
        response.status(400).send("A CSS selector is required");
        return;
      }
      const locator = this.#surface.page.locator(selector);
      if ((await locator.count()) !== 1) {
        response
          .status(400)
          .send("Selector must resolve to exactly one control");
        return;
      }
      await locator.fill(value);
      await this.recordManualAction("fill", {
        selector,
        valueLength: value.length,
        value: "[REDACTED]",
      });
      response.redirect("/");
    });

    app.post("/resolve", async (request, response) => {
      if (!this.humanControlsSession(response)) return;
      const disposition = request.body.disposition;
      if (
        !["approve_once", "human_completed", "declined"].includes(disposition)
      ) {
        response.status(400).send("Unknown resolution");
        return;
      }
      const note =
        typeof request.body.note === "string"
          ? request.body.note.slice(0, 500)
          : "";
      const operator = this.#request?.claimedBy ?? "unknown operator";
      const resolution: InterventionResolution = {
        disposition,
        operator,
        ...(note ? { note } : {}),
      };
      if (this.#request) {
        this.#request.status =
          disposition === "declined" ? "declined" : "resolved";
        this.#request.controller =
          disposition === "declined" ? "none" : "automation";
        this.#request.resolvedAt = new Date().toISOString();
        this.#request.resolutionNote = note || disposition;
        await this.persistRequest();
        await this.#evidence.event("control_transfer", {
          from: "human",
          to: this.#request.controller,
          operator,
          disposition,
          note,
          interventionId: this.#request.id,
        });
      }
      const resolve = this.#resolve;
      this.#resolve = undefined;
      resolve?.(resolution);
      response.send(this.renderResolved(resolution));
    });

    this.#server = await new Promise<Server>((resolve) => {
      const server = app.listen(this.#port, "127.0.0.1", () => resolve(server));
    });
  }

  async close(): Promise<void> {
    if (!this.#server) return;
    await new Promise<void>((resolve, reject) => {
      this.#server?.close((error) => (error ? reject(error) : resolve()));
    });
    this.#server = undefined;
  }

  private humanControlsSession(response: express.Response): boolean {
    if (
      !this.#request ||
      this.#request.status !== "claimed" ||
      this.#request.controller !== "human"
    ) {
      response
        .status(409)
        .send("Claim the active intervention before controlling the session");
      return false;
    }
    return true;
  }

  private async enforceLocationAfterManualAction(): Promise<void> {
    const decision = this.#policy.evaluateLocation(this.#surface.currentUrl());
    if (decision.decision === "allow") return;
    await this.#evidence.event("policy_decision", {
      decision: "block",
      performedBy: "human",
      reason: decision.reason,
    });
    await this.#surface.page.goBack({ waitUntil: "domcontentloaded" });
  }

  private async recordManualAction(
    action: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.#evidence.event("action_completed", {
      action,
      performedBy: "human",
      operator: this.#request?.claimedBy,
      ...data,
      currentUrl: this.#surface.currentUrl(),
    });
  }

  private async persistRequest(): Promise<void> {
    if (this.#request) {
      await this.#evidence.writeJson("intervention.json", this.#request);
    }
  }

  private render(): string {
    const intervention = this.#request;
    if (!intervention) {
      return page(
        "Operator Console",
        "<h1>No active intervention</h1><p>The console is ready.</p>",
      );
    }
    const claimed = intervention.status === "claimed";
    return page(
      "Live Intervention",
      `<h1>Live Session Intervention</h1>
      <dl>
        <dt>Status</dt><dd>${escapeHtml(intervention.status)}</dd>
        <dt>Controller</dt><dd>${escapeHtml(intervention.controller)}</dd>
        <dt>Goal</dt><dd>${escapeHtml(intervention.goal)}</dd>
        <dt>Reason</dt><dd>${escapeHtml(intervention.reason)}</dd>
        <dt>Requested action</dt><dd>${escapeHtml(intervention.requestedAction)}</dd>
      </dl>
      ${
        intervention.status === "pending"
          ? `<form method="post" action="/claim"><label>Operator name <input name="operator" required maxlength="80" /></label><button>Claim live session</button></form>`
          : ""
      }
      ${
        claimed
          ? `<p class="notice">You control the existing browser session. Click the screenshot to click the corresponding point in the live page.</p>
          <img id="screen" src="/screen.png?t=${Date.now()}" alt="Current live browser session" />
          <form method="post" action="/fill"><h2>Fill a control</h2><label>CSS selector <input name="selector" required /></label><label>Value <input name="value" autocomplete="off" /></label><button>Fill</button></form>
          <form method="post" action="/resolve"><h2>Return control</h2><label>Resolution note <input name="note" maxlength="500" /></label><div class="buttons"><button name="disposition" value="human_completed">I completed the step</button><button name="disposition" value="approve_once">Approve one automated action</button><button class="danger" name="disposition" value="declined">Decline</button></div></form>
          <script>
            const screen = document.querySelector('#screen');
            screen.addEventListener('click', async (event) => {
              const rect = screen.getBoundingClientRect();
              const x = (event.clientX - rect.left) * (screen.naturalWidth / rect.width);
              const y = (event.clientY - rect.top) * (screen.naturalHeight / rect.height);
              await fetch('/click', { method: 'POST', headers: {'content-type':'application/x-www-form-urlencoded'}, body: new URLSearchParams({x: String(x), y: String(y)}) });
              screen.src = '/screen.png?t=' + Date.now();
            });
            setInterval(() => { screen.src = '/screen.png?t=' + Date.now(); }, 2000);
          </script>`
          : ""
      }`,
    );
  }

  private renderResolved(resolution: InterventionResolution): string {
    return page(
      "Control Returned",
      `<h1>Control transfer recorded</h1><p>Resolution: <strong>${escapeHtml(resolution.disposition)}</strong>.</p><p>You may close this page.</p>`,
    );
  }
}

const cleanOperator = (value: unknown): string => {
  if (typeof value !== "string" || value.trim().length < 2) {
    return "local operator";
  }
  return value.trim().slice(0, 80);
};

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const page = (title: string, content: string): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:0 auto;max-width:1100px;padding:24px;color:#17202a;background:#f2f4f7}h1{color:#19324d}dl{display:grid;grid-template-columns:160px 1fr;gap:8px;background:white;padding:18px;border:1px solid #ccd3da}dt{font-weight:700}dd{margin:0}form{background:white;border:1px solid #ccd3da;padding:16px;margin:18px 0}label{display:block;margin:10px 0}input{padding:8px;min-width:300px}button{padding:9px 13px;margin:6px;background:#245d89;color:white;border:0}.danger{background:#9d2d2d}.notice{background:#fff4d5;border:1px solid #b78619;padding:12px}#screen{display:block;max-width:100%;border:2px solid #19324d;cursor:crosshair;background:white}.buttons{display:flex;flex-wrap:wrap}</style></head><body>${content}</body></html>`;
