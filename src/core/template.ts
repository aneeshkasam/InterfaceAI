import { AutomationError } from "./errors.js";
import type { CapabilityAction } from "../schemas/capability.js";

const templatePattern = /\{\{\s*inputs\.([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

export const renderTemplate = (
  template: string,
  inputs: Record<string, unknown>,
): string =>
  template.replace(templatePattern, (_match, key: string) => {
    const value = inputs[key];
    if (value === undefined || value === null) {
      throw new AutomationError({
        category: "invalid_input",
        message: `Template requires missing input: ${key}`,
      });
    }
    return String(value);
  });

export const parameterizeValue = (
  rawValue: string,
  inputs: Record<string, unknown>,
): string => {
  for (const [key, value] of Object.entries(inputs)) {
    if (String(value) === rawValue) {
      return `{{inputs.${key}}}`;
    }
  }
  return rawValue;
};

export const renderActionTemplates = (
  action: CapabilityAction,
  inputs: Record<string, unknown>,
): CapabilityAction => {
  switch (action.kind) {
    case "navigate":
      return {
        ...action,
        urlTemplate: renderTemplate(action.urlTemplate, inputs),
      };
    case "fill":
      return {
        ...action,
        valueTemplate: renderTemplate(action.valueTemplate, inputs),
      };
    case "select":
      return {
        ...action,
        valueTemplate: renderTemplate(action.valueTemplate, inputs),
      };
    default:
      return action;
  }
};

export const parameterizeAction = (
  action: CapabilityAction,
  inputs: Record<string, unknown>,
): CapabilityAction => {
  switch (action.kind) {
    case "navigate":
      return {
        ...action,
        urlTemplate: parameterizeEmbeddedValues(action.urlTemplate, inputs),
      };
    case "fill":
      return {
        ...action,
        valueTemplate: parameterizeValue(action.valueTemplate, inputs),
      };
    case "select":
      return {
        ...action,
        valueTemplate: parameterizeValue(action.valueTemplate, inputs),
      };
    default:
      return action;
  }
};

const parameterizeEmbeddedValues = (
  rawValue: string,
  inputs: Record<string, unknown>,
): string => {
  let result = rawValue;
  for (const [key, value] of Object.entries(inputs)) {
    result = result.replaceAll(String(value), `{{inputs.${key}}}`);
    result = result.replaceAll(
      encodeURIComponent(String(value)),
      `{{inputs.${key}}}`,
    );
  }
  return result;
};
