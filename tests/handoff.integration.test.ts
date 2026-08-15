import type { Server } from "node:http";
import { readFile, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startLegacyApp } from "../src/app/server.js";
import { EvidenceLogger } from "../src/core/evidence.js";
import { PolicyEngine } from "../src/core/policy.js";
import { Redactor } from "../src/core/redaction.js";
import { OperatorConsole } from "../src/handoff/console.js";
import { createPolicy } from "../src/schemas/policy.js";
import { PlaywrightSurface } from "../src/surfaces/playwright-surface.js";

describe("same-session human handoff", () => {
  let app: Server;

  beforeAll(async () => {
    app = await startLegacyApp(4312);
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      app.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it("cedes the live page to a human and resumes after a recorded manual click", async () => {
    const directory = await mkdtemp(
      path.join(os.tmpdir(), "interface-ai-handoff-"),
    );
    const policy = new PolicyEngine(createPolicy("http://127.0.0.1:4312"));
    const evidence = await EvidenceLogger.create({
      rootDirectory: directory,
      mode: "replay",
      runId: "handoff-test",
      redactor: new Redactor(policy.policy),
    });
    const surface = new PlaywrightSurface({ headless: true });
    await surface.start("http://127.0.0.1:4312/session/expired");
    const operator = new OperatorConsole({
      surface,
      evidence,
      policy,
      port: 4412,
    });

    try {
      const resolutionPromise = operator.request({
        runId: "handoff-test",
        capabilityId: "heritage.get_savings_balance",
        goal: "Recover an expired synthetic session.",
        stepId: "submit_member_search",
        reason: "The application session expired",
        requestedAction: "Sign in again and return control.",
        currentUrl: surface.currentUrl(),
        screenshotPath: evidence.screenshotPath("intervention"),
      });

      await waitForConsole();
      await postForm("http://127.0.0.1:4412/claim", {
        operator: "Test Operator",
      });

      const box = await surface.page
        .getByRole("link", { name: "Simulate Operator Sign-In" })
        .boundingBox();
      expect(box).not.toBeNull();
      await postForm("http://127.0.0.1:4412/click", {
        x: String((box?.x ?? 0) + (box?.width ?? 0) / 2),
        y: String((box?.y ?? 0) + (box?.height ?? 0) / 2),
      });
      await surface.page.waitForURL("**/members");

      await postForm("http://127.0.0.1:4412/resolve", {
        disposition: "human_completed",
        note: "Restored the synthetic session.",
      });
      const resolution = await resolutionPromise;

      expect(resolution).toMatchObject({
        disposition: "human_completed",
        operator: "Test Operator",
      });
      expect(surface.currentUrl()).toBe("http://127.0.0.1:4312/members");

      const log = await readFile(evidence.logPath, "utf8");
      expect(log).toContain('"from":"automation","to":"none"');
      expect(log).toContain('"from":"none","to":"human"');
      expect(log).toContain('"performedBy":"human"');
      expect(log).toContain('"from":"human","to":"automation"');
    } finally {
      await operator.close();
      await surface.close();
    }
  });
});

const waitForConsole = async (): Promise<void> => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:4412/state");
      if (response.ok) return;
    } catch {
      // Retry while the loopback listener starts.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Operator console did not start");
};

const postForm = async (
  url: string,
  values: Record<string, string>,
): Promise<void> => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values),
    redirect: "manual",
  });
  expect([200, 204, 302]).toContain(response.status);
};
