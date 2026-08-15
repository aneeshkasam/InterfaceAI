import type { BusinessOutcome, Compatibility } from "./profile-types.js";

export const heritageProfile: {
  compatibility: Compatibility;
  businessOutcomes: BusinessOutcome[];
} = {
  compatibility: {
    application: "Heritage Core Processing training console",
    vendor: "Heritage",
    product: "Core Processing",
    versions: ["training-1.x"],
    surface: "legacy_web",
    routePatterns: ["/members", "/members/:member_id"],
  },
  businessOutcomes: [
    {
      code: "MEMBER_NOT_FOUND",
      description: "No member exists for the supplied synthetic member number.",
      terminal: true,
      when: [
        {
          kind: "visible",
          target: {
            description: "No member found message",
            strategies: [
              { kind: "text", text: "No member found.", exact: false },
            ],
            requireUnique: true,
          },
        },
      ],
    },
    {
      code: "ACCESS_DENIED",
      description:
        "The current operator role cannot view the requested member.",
      terminal: true,
      when: [
        {
          kind: "visible",
          target: {
            description: "Permission denied message",
            strategies: [
              { kind: "text", text: "Permission denied.", exact: false },
            ],
            requireUnique: true,
          },
        },
      ],
    },
  ],
};
