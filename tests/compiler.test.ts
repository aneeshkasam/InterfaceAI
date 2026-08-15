import { describe, expect, it } from "vitest";
import { compileCapability } from "../src/discovery/compiler.js";
import { heritageProfile } from "../src/discovery/profile.js";

describe("discovery compiler", () => {
  it("turns successful actions into a parameterized draft artifact", () => {
    const artifact = compileCapability({
      runId: "test-discovery-run",
      contract: {
        id: "heritage.get_savings_balance",
        name: "Get savings balance",
        description: "Look up a member and extract the balance.",
        inputs: { member_id: "10001" },
        outputs: {
          savings_balance: {
            type: "money",
            description: "Current savings balance.",
            sensitive: true,
            currency: "USD",
          },
        },
      },
      profile: heritageProfile,
      entryPoint: "http://127.0.0.1:4310/members",
      trace: [
        {
          reasoning: "Enter the invocation member number.",
          risk: "reversible",
          action: {
            kind: "fill",
            target: {
              description: "Member Number input",
              strategies: [
                {
                  kind: "accessible",
                  role: "textbox",
                  name: "Member Number",
                  exact: true,
                },
              ],
              requireUnique: true,
            },
            valueTemplate: "10001",
          },
        },
        {
          reasoning: "Extract the requested output.",
          risk: "safe",
          action: {
            kind: "extract",
            target: {
              description: "Savings balance",
              strategies: [
                { kind: "css", selector: "[data-field='savings-balance']" },
              ],
              requireUnique: true,
            },
            output: "savings_balance",
            transform: "money",
          },
        },
      ],
      finalObservation: {
        url: "http://127.0.0.1:4310/members/10001",
        title: "Member Account Summary | Heritage Core",
        accessibilityTree: "",
        visibleText: "",
        viewport: { width: 1365, height: 820 },
      },
    });

    expect(artifact.status).toBe("draft");
    expect(JSON.stringify(artifact)).not.toContain("10001");
    expect(artifact.steps[0]?.action).toMatchObject({
      kind: "navigate",
      urlTemplate: "http://127.0.0.1:4310/members",
    });
    expect(artifact.steps[1]?.action).toMatchObject({
      kind: "fill",
      valueTemplate: "{{inputs.member_id}}",
    });
    expect(artifact.checkpoint[0]).toMatchObject({
      kind: "url",
      pattern: expect.stringContaining("[^/?#]+"),
    });
  });
});
