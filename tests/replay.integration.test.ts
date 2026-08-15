import type { Server } from "node:http";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { startLegacyApp } from "../src/app/server.js";
import { EvidenceLogger } from "../src/core/evidence.js";
import { loadCapability } from "../src/core/loaders.js";
import { PolicyEngine } from "../src/core/policy.js";
import { Redactor } from "../src/core/redaction.js";
import { ReplayEngine } from "../src/engine/replay.js";
import { createPolicy } from "../src/schemas/policy.js";
import { PlaywrightSurface } from "../src/surfaces/playwright-surface.js";

describe("deterministic replay against the live surface", () => {
  let app: Server;
  let tempDirectory: string;

  beforeAll(async () => {
    app = await startLegacyApp(4310);
    tempDirectory = await mkdtemp(path.join(os.tmpdir(), "interface-ai-test-"));
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      app.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it.each([
    ["10001", "success"],
    ["55555", "business_outcome"],
    ["10002", "business_outcome"],
  ])(
    "classifies member %s as %s without model decisions",
    async (memberId, expectedStatus) => {
      const capability = await loadCapability(
        "artifacts/examples/get-savings-balance.v1.json",
      );
      const policy = new PolicyEngine(createPolicy());
      const evidence = await EvidenceLogger.create({
        rootDirectory: tempDirectory,
        mode: "replay",
        runId: `test-${memberId}`,
        redactor: new Redactor(policy.policy),
      });
      const surface = new PlaywrightSurface({ headless: true });

      try {
        const result = await new ReplayEngine({
          runId: `test-${memberId}`,
          capability,
          inputs: { member_id: memberId },
          entryPoint: "http://127.0.0.1:4310",
          surface,
          policy,
          evidence,
        }).run();

        expect(result.status).toBe(expectedStatus);
        if (memberId === "10001" && result.status === "success") {
          expect(result.outputs).toEqual({
            savings_balance: { amount: "1842.53", currency: "USD" },
          });
        }
        if (memberId === "55555" && result.status === "business_outcome") {
          expect(result.code).toBe("MEMBER_NOT_FOUND");
        }
        if (memberId === "10002" && result.status === "business_outcome") {
          expect(result.code).toBe("ACCESS_DENIED");
        }
      } finally {
        await surface.close();
      }
    },
  );

  it("restarts from the first safe boundary after a human restores an expired session", async () => {
    const capability = await loadCapability(
      "artifacts/examples/get-savings-balance.v1.json",
    );
    const policy = new PolicyEngine(createPolicy());
    const evidence = await EvidenceLogger.create({
      rootDirectory: tempDirectory,
      mode: "replay",
      runId: "test-session-recovery",
      redactor: new Redactor(policy.policy),
    });
    const surface = new PlaywrightSurface({ headless: true });

    try {
      const result = await new ReplayEngine({
        runId: "test-session-recovery",
        capability,
        inputs: { member_id: "10001" },
        entryPoint: "http://127.0.0.1:4310/session/expire-next",
        surface,
        policy,
        evidence,
        intervention: {
          request: async () => {
            await surface.page
              .getByRole("link", { name: "Simulate Operator Sign-In" })
              .click();
            return {
              disposition: "human_completed" as const,
              operator: "Test Operator",
              note: "Restored the synthetic session.",
            };
          },
        },
      }).run();

      expect(result.status).toBe("success");
    } finally {
      await surface.close();
    }
  });
});
