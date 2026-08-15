import { describe, expect, it } from "vitest";
import { hardenRecordedAction } from "../src/discovery/locator-learning.js";

describe("locator learning", () => {
  it("replaces discovery-value text targeting with a stable learned extractor", () => {
    const hardened = hardenRecordedAction(
      {
        kind: "extract",
        target: {
          description: "Savings balance",
          strategies: [{ kind: "text", text: "$1,842.53", exact: true }],
          requireUnique: true,
        },
        output: "savings_balance",
        transform: "money",
      },
      [{ kind: "css", selector: '[data-field="savings-balance"]' }],
    );

    expect(hardened).toMatchObject({
      kind: "extract",
      target: {
        strategies: [
          { kind: "css", selector: '[data-field="savings-balance"]' },
        ],
      },
    });
  });

  it("keeps semantic locators first and appends learned CSS fallbacks", () => {
    const hardened = hardenRecordedAction(
      {
        kind: "fill",
        target: {
          description: "Member Number",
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
        valueTemplate: "{{inputs.member_id}}",
      },
      [{ kind: "css", selector: 'input[name="memberId"]' }],
    );

    if (!("target" in hardened)) throw new Error("Expected a targeted action");
    expect(hardened.target.strategies).toEqual([
      {
        kind: "accessible",
        role: "textbox",
        name: "Member Number",
        exact: true,
      },
      { kind: "css", selector: 'input[name="memberId"]' },
    ]);
  });
});
