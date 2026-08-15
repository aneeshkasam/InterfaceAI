import "dotenv/config";
import path from "node:path";
import { z } from "zod";

const booleanFromString = z
  .enum(["true", "false"])
  .default("true")
  .transform((value) => value === "true");

const environmentSchema = z.object({
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENAI_MODEL: z.string().min(1).default("gpt-5.1"),
  APP_BASE_URL: z.url().default("http://127.0.0.1:4310"),
  APP_PORT: z.coerce.number().int().positive().default(4310),
  OPERATOR_PORT: z.coerce.number().int().positive().default(4311),
  HEADLESS: booleanFromString,
  EVIDENCE_DIR: z.string().min(1).default("evidence/runs"),
  ARTIFACT_DIR: z.string().min(1).default("artifacts/generated"),
});

const parsed = environmentSchema.parse(process.env);

export const config = {
  openAiApiKey: parsed.OPENAI_API_KEY,
  openAiModel: parsed.OPENAI_MODEL,
  appBaseUrl: parsed.APP_BASE_URL,
  appPort: parsed.APP_PORT,
  operatorPort: parsed.OPERATOR_PORT,
  headless: parsed.HEADLESS,
  evidenceDir: path.resolve(parsed.EVIDENCE_DIR),
  artifactDir: path.resolve(parsed.ARTIFACT_DIR),
} as const;
