import { readFile } from "node:fs/promises";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { AutomationError } from "../core/errors.js";
import type { SurfaceObservation } from "../core/types.js";

const modelLocatorStrategySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("accessible"),
    role: z.enum([
      "button",
      "checkbox",
      "combobox",
      "dialog",
      "heading",
      "link",
      "listbox",
      "menuitem",
      "option",
      "radio",
      "row",
      "table",
      "textbox",
    ]),
    name: z.string(),
    exact: z.boolean(),
  }),
  z.object({ kind: z.literal("label"), text: z.string(), exact: z.boolean() }),
  z.object({ kind: z.literal("text"), text: z.string(), exact: z.boolean() }),
  z.object({ kind: z.literal("css"), selector: z.string() }),
  z.object({
    kind: z.literal("coordinates"),
    x: z.number(),
    y: z.number(),
    referenceWidth: z.number(),
    referenceHeight: z.number(),
  }),
]);

const modelTargetSchema = z.object({
  description: z.string(),
  strategies: z.array(modelLocatorStrategySchema).min(1),
  requireUnique: z.boolean(),
});

const modelConditionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), pattern: z.string() }),
  z.object({ kind: z.literal("visible"), target: modelTargetSchema }),
  z.object({ kind: z.literal("hidden"), target: modelTargetSchema }),
  z.object({
    kind: z.literal("text"),
    target: modelTargetSchema,
    pattern: z.string(),
  }),
  z.object({ kind: z.literal("title"), pattern: z.string() }),
]);

const modelActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("navigate"), urlTemplate: z.string() }),
  z.object({ kind: z.literal("click"), target: modelTargetSchema }),
  z.object({
    kind: z.literal("fill"),
    target: modelTargetSchema,
    valueTemplate: z.string(),
  }),
  z.object({
    kind: z.literal("select"),
    target: modelTargetSchema,
    valueTemplate: z.string(),
  }),
  z.object({
    kind: z.literal("wait"),
    condition: modelConditionSchema,
    timeoutMs: z.number(),
  }),
  z.object({
    kind: z.literal("extract"),
    target: modelTargetSchema,
    output: z.string(),
    transform: z.enum(["text", "trim", "money", "integer"]),
  }),
]);

export const modelDecisionEnvelopeSchema = z.object({
  decision: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("act"),
      reasoning: z.string(),
      risk: z.enum(["safe", "reversible", "risky", "irreversible"]),
      action: modelActionSchema,
    }),
    z.object({
      kind: z.literal("complete"),
      reasoning: z.string(),
      summary: z.string(),
    }),
    z.object({
      kind: z.literal("escalate"),
      reasoning: z.string(),
      requestedAction: z.string(),
    }),
  ]),
});

export type ModelDecision = z.infer<
  typeof modelDecisionEnvelopeSchema
>["decision"];

export type DecisionRequest = {
  goal: string;
  inputs: Record<string, unknown>;
  requiredOutputs: Record<string, string>;
  observation: SurfaceObservation;
  priorActions: Array<{ action: string; result: string }>;
  feedback?: string;
};

export interface DecisionModel {
  decide(request: DecisionRequest): Promise<ModelDecision>;
}

const systemPrompt = `You are discovering a reusable UI automation against a synthetic training application.
Return exactly one schema-valid decision per turn.

Rules:
- Work only toward the stated goal and only on the currently observed page.
- Use accessibility/label/text locators first. Add a CSS fallback when the observation supports one. Coordinates are last resort.
- Put invocation data in {{inputs.<name>}} templates. Do not copy runtime input values into the recorded action.
- Classify risk honestly. Searching, navigating, reading, and extracting are safe. Filling an unsubmitted form is reversible. Creating, submitting, deleting, posting, transferring, or approving a business record is risky or irreversible.
- Use an extract action for every required output before returning complete.
- Never invent controls that are not in the observation.
- If a state is ambiguous, unsafe, blocked, or requires credentials, escalate.
- Return complete only when the visible UI proves the goal and all required outputs have been extracted.`;

export class OpenAiDecisionModel implements DecisionModel {
  readonly #client: OpenAI;
  readonly #model: string;

  constructor(options: { apiKey: string; model: string }) {
    this.#client = new OpenAI({ apiKey: options.apiKey });
    this.#model = options.model;
  }

  async decide(request: DecisionRequest): Promise<ModelDecision> {
    const content: Array<
      | { type: "input_text"; text: string }
      | { type: "input_image"; image_url: string; detail: "low" }
    > = [
      {
        type: "input_text",
        text: JSON.stringify({
          goal: request.goal,
          inputs: Object.fromEntries(
            Object.keys(request.inputs).map((name) => [
              name,
              `{{inputs.${name}}}`,
            ]),
          ),
          requiredOutputs: request.requiredOutputs,
          currentUrl: request.observation.url,
          title: request.observation.title,
          viewport: request.observation.viewport,
          accessibilityTree: request.observation.accessibilityTree,
          visibleText: request.observation.visibleText,
          priorActions: request.priorActions,
          feedback: request.feedback ?? "",
        }),
      },
    ];

    if (request.observation.screenshotPath) {
      const screenshot = await readFile(request.observation.screenshotPath);
      content.push({
        type: "input_image",
        image_url: `data:image/png;base64,${screenshot.toString("base64")}`,
        detail: "low",
      });
    }

    try {
      const response = await this.#client.responses.parse({
        model: this.#model,
        store: false,
        instructions: systemPrompt,
        input: [{ role: "user", content }],
        text: {
          format: zodTextFormat(
            modelDecisionEnvelopeSchema,
            "computer_use_decision",
          ),
        },
      });

      if (!response.output_parsed) {
        throw new AutomationError({
          category: "model_error",
          message: "The model returned no schema-valid decision",
          recoverable: true,
        });
      }
      return response.output_parsed.decision;
    } catch (error) {
      if (error instanceof AutomationError) {
        throw error;
      }
      throw new AutomationError({
        category: "model_error",
        message: error instanceof Error ? error.message : String(error),
        recoverable: true,
        cause: error,
      });
    }
  }
}
