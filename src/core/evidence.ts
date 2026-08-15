import { mkdir, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import type { RunMode } from "./types.js";
import type { EvidenceEvent } from "../schemas/run.js";
import { evidenceEventSchema } from "../schemas/run.js";
import { Redactor } from "./redaction.js";

export class EvidenceLogger {
  readonly runDirectory: string;
  readonly logPath: string;
  readonly #mode: RunMode;
  readonly #runId: string;
  readonly #redactor: Redactor;
  #sequence = 0;

  private constructor(options: {
    runDirectory: string;
    mode: RunMode;
    runId: string;
    redactor: Redactor;
  }) {
    this.runDirectory = options.runDirectory;
    this.logPath = path.join(options.runDirectory, "events.jsonl");
    this.#mode = options.mode;
    this.#runId = options.runId;
    this.#redactor = options.redactor;
  }

  static async create(options: {
    rootDirectory: string;
    mode: RunMode;
    runId: string;
    redactor: Redactor;
  }): Promise<EvidenceLogger> {
    const runDirectory = path.join(options.rootDirectory, options.runId);
    await mkdir(runDirectory, { recursive: true });
    const logger = new EvidenceLogger({ ...options, runDirectory });
    await writeFile(logger.logPath, "", { encoding: "utf8", mode: 0o600 });
    return logger;
  }

  async event(
    type: EvidenceEvent["type"],
    data: Record<string, unknown>,
    stepId?: string,
  ): Promise<void> {
    const event = evidenceEventSchema.parse({
      sequence: this.#sequence++,
      timestamp: new Date().toISOString(),
      runId: this.#runId,
      mode: this.#mode,
      type,
      ...(stepId ? { stepId } : {}),
      data: this.#redactor.redact(data),
    });
    await appendFile(this.logPath, `${JSON.stringify(event)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  screenshotPath(label: string): string {
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_");
    return path.join(
      this.runDirectory,
      `${String(this.#sequence).padStart(3, "0")}-${safeLabel}.png`,
    );
  }

  referencePath(filePath: string): string {
    return path.relative(process.cwd(), filePath).replaceAll(path.sep, "/");
  }

  async writeJson(filename: string, value: unknown): Promise<string> {
    const safeFilename = filename.replace(/[^a-zA-Z0-9_.-]/g, "_");
    const outputPath = path.join(this.runDirectory, safeFilename);
    await writeFile(
      outputPath,
      `${JSON.stringify(this.#redactor.redact(value), null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    return outputPath;
  }
}
