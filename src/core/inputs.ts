import type { Capability } from "../schemas/capability.js";
import { AutomationError } from "./errors.js";

export const validateInputs = (
  capability: Capability,
  inputs: Record<string, unknown>,
): Record<string, unknown> => {
  const validated: Record<string, unknown> = {};

  for (const [name, definition] of Object.entries(capability.inputs)) {
    const value = inputs[name];

    if (value === undefined || value === null || value === "") {
      if (definition.required) {
        throw new AutomationError({
          category: "invalid_input",
          message: `Required input is missing: ${name}`,
        });
      }
      continue;
    }

    if (definition.type === "string" && typeof value !== "string") {
      throw invalidType(name, "string", typeof value);
    }
    if (
      definition.type === "integer" &&
      (!Number.isInteger(value) || typeof value !== "number")
    ) {
      throw invalidType(name, "integer", typeof value);
    }
    if (definition.type === "boolean" && typeof value !== "boolean") {
      throw invalidType(name, "boolean", typeof value);
    }
    if (
      definition.pattern &&
      typeof value === "string" &&
      !new RegExp(definition.pattern).test(value)
    ) {
      throw new AutomationError({
        category: "invalid_input",
        message: `Input ${name} does not match its required format`,
        expected: definition.pattern,
        observed: "redacted input",
      });
    }
    if (
      typeof value === "number" &&
      definition.minimum !== undefined &&
      value < definition.minimum
    ) {
      throw new AutomationError({
        category: "invalid_input",
        message: `Input ${name} is below its minimum`,
      });
    }
    if (
      typeof value === "number" &&
      definition.maximum !== undefined &&
      value > definition.maximum
    ) {
      throw new AutomationError({
        category: "invalid_input",
        message: `Input ${name} exceeds its maximum`,
      });
    }

    validated[name] = value;
  }

  const unknownInputs = Object.keys(inputs).filter(
    (name) => !(name in capability.inputs),
  );
  if (unknownInputs.length > 0) {
    throw new AutomationError({
      category: "invalid_input",
      message: `Unknown input(s): ${unknownInputs.join(", ")}`,
    });
  }

  return validated;
};

const invalidType = (name: string, expected: string, observed: string) =>
  new AutomationError({
    category: "invalid_input",
    message: `Input ${name} has the wrong type`,
    expected,
    observed,
  });
