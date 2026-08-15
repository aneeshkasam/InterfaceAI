import type {
  CapabilityAction,
  CapabilityStep,
} from "../schemas/capability.js";
import type { Policy } from "../schemas/policy.js";

export type PolicyDecision =
  | {
      decision: "allow";
      reason: string;
      effectiveRisk?: CapabilityStep["risk"];
    }
  | {
      decision: "block";
      reason: string;
      effectiveRisk?: CapabilityStep["risk"];
    }
  | {
      decision: "require_human";
      reason: string;
      effectiveRisk?: CapabilityStep["risk"];
    };

export class PolicyEngine {
  constructor(readonly policy: Policy) {}

  evaluate(
    action: CapabilityAction,
    risk: CapabilityStep["risk"],
    currentUrl: string,
  ): PolicyDecision {
    if (!this.policy.allowedActions.includes(action.kind)) {
      return {
        decision: "block",
        reason: `Action type is not allowlisted: ${action.kind}`,
      };
    }

    const currentLocationDecision = this.evaluateLocation(currentUrl);
    if (currentLocationDecision.decision !== "allow") {
      return currentLocationDecision;
    }

    if (action.kind === "navigate") {
      const destinationDecision = this.evaluateLocation(
        action.urlTemplate,
        currentUrl,
      );
      if (destinationDecision.decision !== "allow") {
        return destinationDecision;
      }
    }

    const effectiveRisk = maximumRisk(risk, inferMinimumRisk(action));
    const handling = this.policy.riskHandling[effectiveRisk];
    if (handling === "block") {
      return {
        decision: "block",
        reason: `${effectiveRisk} actions are blocked by policy`,
        effectiveRisk,
      };
    }
    if (handling === "require_human") {
      return {
        decision: "require_human",
        reason: `${effectiveRisk} actions require human approval`,
        effectiveRisk,
      };
    }

    return {
      decision: "allow",
      reason: `${effectiveRisk} ${action.kind} is allowlisted`,
      effectiveRisk,
    };
  }

  evaluateDiscoveredAction(
    action: CapabilityAction,
    currentUrl: string,
  ): PolicyDecision {
    return this.evaluate(action, this.classifyAction(action), currentUrl);
  }

  classifyAction(action: CapabilityAction): CapabilityStep["risk"] {
    return inferMinimumRisk(action);
  }

  evaluateLocation(candidate: string, base?: string): PolicyDecision {
    let location: URL;
    try {
      location = new URL(candidate, base);
    } catch {
      return { decision: "block", reason: "Location is not a valid URL" };
    }

    if (!this.policy.allowedOrigins.includes(location.origin)) {
      return {
        decision: "block",
        reason: `Origin is not allowlisted: ${location.origin}`,
      };
    }

    const matchesRoute = this.policy.allowedRoutePatterns.some((pattern) =>
      new RegExp(pattern).test(location.pathname),
    );
    if (!matchesRoute) {
      return {
        decision: "block",
        reason: `Route is not allowlisted: ${location.pathname}`,
      };
    }

    return { decision: "allow", reason: "Origin and route are allowlisted" };
  }
}

const riskOrder = ["safe", "reversible", "risky", "irreversible"] as const;

const maximumRisk = (
  declared: CapabilityStep["risk"],
  inferred: CapabilityStep["risk"],
): CapabilityStep["risk"] =>
  riskOrder[
    Math.max(riskOrder.indexOf(declared), riskOrder.indexOf(inferred))
  ] ?? "irreversible";

const inferMinimumRisk = (action: CapabilityAction): CapabilityStep["risk"] => {
  if (action.kind === "fill" || action.kind === "select") {
    return "reversible";
  }
  if (action.kind !== "click") {
    return "safe";
  }

  const target = [
    action.target.description,
    ...action.target.strategies.flatMap((strategy) => {
      if (strategy.kind === "accessible") return [strategy.name];
      if (strategy.kind === "label" || strategy.kind === "text") {
        return [strategy.text];
      }
      return [];
    }),
  ]
    .join(" ")
    .toLowerCase();
  if (
    /\b(delete|transfer|post|create|approve|confirm|pay|withdraw|disburse|open (?:an? )?(?:sub-?)?account|close (?:an? )?account)\b/.test(
      target,
    ) ||
    /\bsubmit\s+(?:account|application|transfer|payment|transaction|change|request)\b/.test(
      target,
    )
  ) {
    return "risky";
  }
  return "safe";
};
