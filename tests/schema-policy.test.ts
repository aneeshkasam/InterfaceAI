import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { capabilitySchema } from "../src/schemas/capability.js";
import { createPolicy } from "../src/schemas/policy.js";
import { PolicyEngine } from "../src/core/policy.js";
import { Redactor } from "../src/core/redaction.js";
import { zodTextFormat } from "openai/helpers/zod";
import { modelDecisionEnvelopeSchema } from "../src/discovery/model.js";

describe("capability contract", () => {
  it("parses the reviewable example artifact", async () => {
    const raw = await readFile(
      "artifacts/examples/get-savings-balance.v1.json",
      "utf8",
    );
    const artifact = capabilitySchema.parse(JSON.parse(raw));

    expect(artifact.schemaVersion).toBe("1.0");
    expect(artifact.inputs.member_id?.sensitive).toBe(true);
    expect(artifact.outputs.savings_balance?.type).toBe("money");
    expect(artifact.checkpoint).toHaveLength(2);
  });

  it("produces a strict root-object schema for model decisions", () => {
    const format = zodTextFormat(
      modelDecisionEnvelopeSchema,
      "computer_use_decision",
    );
    expect(format.type).toBe("json_schema");
    expect(format.strict).toBe(true);
    expect(format.schema).toMatchObject({ type: "object" });
  });
});

describe("policy guardrails", () => {
  const policy = new PolicyEngine(createPolicy());

  it("allows a safe local action", () => {
    expect(
      policy.evaluate(
        { kind: "navigate", urlTemplate: "http://127.0.0.1:4310/members" },
        "safe",
        "http://127.0.0.1:4310/",
      ).decision,
    ).toBe("allow");
  });

  it("blocks navigation outside the origin allowlist", () => {
    expect(
      policy.evaluate(
        { kind: "navigate", urlTemplate: "https://example.com/members" },
        "safe",
        "http://127.0.0.1:4310/",
      ).decision,
    ).toBe("block");
  });

  it("raises the risk floor even when a model labels submit as safe", () => {
    expect(
      policy.evaluate(
        {
          kind: "click",
          target: {
            description: "Submit Account button",
            strategies: [
              {
                kind: "accessible",
                role: "button",
                name: "Submit Account",
                exact: true,
              },
            ],
            requireUnique: true,
          },
        },
        "safe",
        "http://127.0.0.1:4310/members/10001/subaccounts/review",
      ).decision,
    ).toBe("require_human");
  });

  it("uses the policy classifier for discovery instead of model over-classification", () => {
    const action = {
      kind: "click" as const,
      target: {
        description: "Search button",
        strategies: [
          {
            kind: "accessible" as const,
            role: "button" as const,
            name: "Search",
            exact: true,
          },
        ],
        requireUnique: true,
      },
    };

    expect(
      policy.evaluateDiscoveredAction(action, "http://127.0.0.1:4310/members"),
    ).toMatchObject({ decision: "allow", effectiveRisk: "safe" });
  });

  it("does not confuse an HTML submit control with a business submission", () => {
    expect(
      policy.evaluateDiscoveredAction(
        {
          kind: "click",
          target: {
            description: "Search button",
            strategies: [
              {
                kind: "css",
                selector:
                  "form[action='/members/search'] button[type='submit']",
              },
            ],
            requireUnique: true,
          },
        },
        "http://127.0.0.1:4310/members",
      ),
    ).toMatchObject({ decision: "allow", effectiveRisk: "safe" });
  });
});

describe("redaction", () => {
  it("redacts keyed sensitive values, member routes, balances, credentials, and identifiers", () => {
    const redactor = new Redactor(createPolicy());
    const redacted = redactor.redact({
      member_id: "10001",
      savings_balance: "1842.53",
      url: "http://127.0.0.1:4310/members/10001",
      note: "member 10001 used sk-example_1234567890abcdef in proj_example123",
    });
    const serialized = JSON.stringify(redacted);

    expect(serialized).not.toContain("10001");
    expect(serialized).not.toContain("1842.53");
    expect(serialized).not.toContain("sk-example_1234567890abcdef");
    expect(serialized).not.toContain("proj_example123");
    expect(serialized).toContain("[REDACTED]");
  });
});
