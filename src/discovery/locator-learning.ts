import type {
  CapabilityAction,
  LocatorStrategy,
} from "../schemas/capability.js";

export const hardenRecordedAction = (
  action: CapabilityAction,
  learnedStrategies: LocatorStrategy[] | undefined,
): CapabilityAction => {
  if (!("target" in action) || !learnedStrategies?.length) {
    return action;
  }

  const retainedStrategies =
    action.kind === "extract"
      ? action.target.strategies.filter((strategy) => strategy.kind !== "text")
      : action.target.strategies;
  const ordered =
    action.kind === "extract"
      ? [...learnedStrategies, ...retainedStrategies]
      : [...retainedStrategies, ...learnedStrategies];
  const strategies = deduplicate(ordered);

  return {
    ...action,
    target: {
      ...action.target,
      strategies,
    },
  } as CapabilityAction;
};

const deduplicate = (strategies: LocatorStrategy[]): LocatorStrategy[] => {
  const seen = new Set<string>();
  return strategies.filter((strategy) => {
    const key = JSON.stringify(strategy);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
