#!/usr/bin/env node
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { startLegacyApp } from "./app/server.js";
import { config } from "./config.js";
import { EvidenceLogger } from "./core/evidence.js";
import { loadCapability } from "./core/loaders.js";
import { PolicyEngine } from "./core/policy.js";
import { Redactor } from "./core/redaction.js";
import { OpenAiDecisionModel } from "./discovery/model.js";
import { heritageProfile } from "./discovery/profile.js";
import { DiscoveryEngine } from "./engine/discovery.js";
import { ReplayEngine } from "./engine/replay.js";
import { OperatorConsole } from "./handoff/console.js";
import { createPolicy } from "./schemas/policy.js";
import type { OutputDefinition } from "./schemas/capability.js";
import { PlaywrightSurface } from "./surfaces/playwright-surface.js";

const command = process.argv[2] ?? "help";
const argumentsList = process.argv.slice(3);

const main = async (): Promise<void> => {
  switch (command) {
    case "app":
      await runApp();
      return;
    case "replay":
      process.exitCode = await runReplay(argumentsList);
      return;
    case "discover":
      process.exitCode = await runDiscovery(argumentsList);
      return;
    case "demo-offline":
      process.exitCode = await runOfflineDemo();
      return;
    case "help":
    case "--help":
    case "-h":
      printHelp();
      return;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
};

const runApp = async (): Promise<void> => {
  const server = await startLegacyApp(config.appPort);
  process.stdout.write(`Heritage Core training app: ${config.appBaseUrl}\n`);
  const stop = async () => {
    await closeServer(server);
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await new Promise(() => undefined);
};

const runReplay = async (
  args: string[],
  existingApp?: Server,
): Promise<number> => {
  const flags = parseFlags(args);
  const artifactPath = path.resolve(
    readSingleFlag(flags, "artifact") ??
      "artifacts/examples/get-savings-balance.v1.json",
  );
  const inputs = parseKeyValueFlags(
    readMultiFlag(flags, "input", ["member_id=10001"]),
  );
  const runId = createRunId("replay");
  const policy = new PolicyEngine(createPolicy(config.appBaseUrl));
  const redactor = new Redactor(policy.policy);
  const evidence = await EvidenceLogger.create({
    rootDirectory: path.resolve(
      readSingleFlag(flags, "evidence-dir") ?? config.evidenceDir,
    ),
    mode: "replay",
    runId,
    redactor,
  });
  const surface = new PlaywrightSurface({
    headless: flags.headed ? false : config.headless,
  });
  const operator = new OperatorConsole({
    surface,
    evidence,
    policy,
    port: config.operatorPort,
  });
  const app = existingApp ?? (await ensureLocalApp());

  try {
    const capability = await loadCapability(artifactPath);
    const engine = new ReplayEngine({
      runId,
      capability,
      inputs,
      entryPoint: flags["expire-session-once"]
        ? `${config.appBaseUrl}/session/expire-next`
        : config.appBaseUrl,
      surface,
      policy,
      evidence,
      ...(flags["no-handoff"] ? {} : { intervention: operator }),
    });
    const result = await engine.run();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.status === "failure" ? 1 : 0;
  } finally {
    await operator.close();
    await surface.close();
    if (app && !existingApp) await closeServer(app);
  }
};

const runDiscovery = async (args: string[]): Promise<number> => {
  if (!config.openAiApiKey) {
    throw new Error(
      "OPENAI_API_KEY is required for a genuine discovery run. Copy .env.example to .env and add a key.",
    );
  }

  const flags = parseFlags(args);
  const inputs = parseKeyValueFlags(
    readMultiFlag(flags, "input", ["member_id=10001"]),
  );
  const outputs = parseOutputs(
    readMultiFlag(flags, "output", ["savings_balance:money"]),
  );
  const goal =
    readSingleFlag(flags, "goal") ??
    "Look up the supplied member and return their current savings balance.";
  const target =
    readSingleFlag(flags, "target") ?? `${config.appBaseUrl}/members`;
  const runId = createRunId("discovery");
  const policy = new PolicyEngine(createPolicy(config.appBaseUrl));
  const redactor = new Redactor(policy.policy);
  const evidence = await EvidenceLogger.create({
    rootDirectory: path.resolve(
      readSingleFlag(flags, "evidence-dir") ?? config.evidenceDir,
    ),
    mode: "discovery",
    runId,
    redactor,
  });
  const surface = new PlaywrightSurface({
    headless: flags.headed ? false : config.headless,
  });
  const operator = new OperatorConsole({
    surface,
    evidence,
    policy,
    port: config.operatorPort,
  });
  const app = await ensureLocalApp();

  try {
    const engine = new DiscoveryEngine({
      runId,
      goal,
      target,
      contract: {
        id: readSingleFlag(flags, "id") ?? "heritage.get_savings_balance",
        name: readSingleFlag(flags, "name") ?? "Get savings balance",
        description: goal,
        inputs,
        inputHints: {
          member_id: {
            type: "string",
            description:
              "Synthetic five-digit member number supplied for this invocation.",
            required: true,
            sensitive: true,
            pattern: "^\\d{5}$",
            exampleRedacted: "10***",
          },
        },
        outputs,
      },
      profile: heritageProfile,
      model: new OpenAiDecisionModel({
        apiKey: config.openAiApiKey,
        model: config.openAiModel,
      }),
      surface,
      policy,
      evidence,
      artifactDirectory: config.artifactDir,
      intervention: operator,
    });
    const result = await engine.run();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.status === "failure" ? 1 : 0;
  } finally {
    await operator.close();
    await surface.close();
    if (app) await closeServer(app);
  }
};

const runOfflineDemo = async (): Promise<number> => {
  const app = await ensureLocalApp();
  try {
    process.stdout.write("\n=== Successful deterministic replay ===\n");
    const success = await runReplay(["--input", "member_id=10001"], app);
    process.stdout.write("\n=== Known business outcome replay ===\n");
    const notFound = await runReplay(["--input", "member_id=55555"], app);
    return success || notFound;
  } finally {
    if (app) await closeServer(app);
  }
};

const ensureLocalApp = async (): Promise<Server | undefined> => {
  try {
    const response = await fetch(config.appBaseUrl, {
      signal: AbortSignal.timeout(800),
    });
    if (response.ok) return undefined;
  } catch {
    // Start the bundled application below.
  }
  return startLegacyApp(config.appPort);
};

type Flags = Record<string, string[] | true>;

const parseFlags = (args: string[]): Flags => {
  const flags: Flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument?.startsWith("--")) {
      throw new Error(`Unexpected argument: ${argument ?? ""}`);
    }
    const name = argument.slice(2);
    const next = args[index + 1];
    if (!next || next.startsWith("--")) {
      flags[name] = true;
      continue;
    }
    const existing = flags[name];
    flags[name] = [...(Array.isArray(existing) ? existing : []), next];
    index += 1;
  }
  return flags;
};

const readSingleFlag = (flags: Flags, name: string): string | undefined => {
  const value = flags[name];
  return Array.isArray(value) ? value.at(-1) : undefined;
};

const readMultiFlag = (
  flags: Flags,
  name: string,
  fallback: string[],
): string[] => {
  const value = flags[name];
  return Array.isArray(value) ? value : fallback;
};

const parseKeyValueFlags = (values: string[]): Record<string, string> =>
  Object.fromEntries(
    values.map((entry) => {
      const separator = entry.indexOf("=");
      if (separator <= 0)
        throw new Error(`Expected name=value, received: ${entry}`);
      return [entry.slice(0, separator), entry.slice(separator + 1)];
    }),
  );

const parseOutputs = (values: string[]): Record<string, OutputDefinition> =>
  Object.fromEntries(
    values.map((entry) => {
      const [name, type] = entry.split(":");
      if (
        !name ||
        !type ||
        !["string", "integer", "boolean", "money"].includes(type)
      ) {
        throw new Error(
          `Expected output_name:string|integer|boolean|money, received: ${entry}`,
        );
      }
      return [
        name,
        {
          type: type as OutputDefinition["type"],
          description: `Value extracted for ${name.replaceAll("_", " ")}.`,
          sensitive: /balance|account|member/i.test(name),
          ...(type === "money" ? { currency: "USD" } : {}),
        },
      ];
    }),
  );

const createRunId = (mode: string): string =>
  `${mode}-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });

const printHelp = (): void => {
  process.stdout.write(`Computer-use automation demo

Commands:
  npm run app
  npm run discover -- --goal "..." --input member_id=10001 --output savings_balance:money
  npm run replay -- --artifact artifacts/examples/get-savings-balance.v1.json --input member_id=10001
  npm run demo:offline

Add --headed to discovery or replay to watch the browser. The local app is started automatically.
`);
};

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
