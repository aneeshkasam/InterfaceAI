# Computer-Use Capability Recorder

A focused implementation of interface.ai's discover-once, replay-many computer-use system. An LLM drives a real browser during discovery; successful schema-validated actions become a typed capability artifact; production replay executes that artifact without an LLM deciding what to do.

The bundled target is a synthetic, deliberately legacy-style banking console. It contains table layouts and modest semantics rather than test IDs, while safely providing realistic success, not-found, permission, validation, slow-load, session-expiry, and risky-action states.

## What is implemented

- Real observe → decide → policy-check → act discovery loop using accessibility snapshots, screenshots, and OpenAI structured outputs.
- Versioned Zod-validated capability artifacts with typed inputs/outputs, ordered locator fallbacks, risk labels, retry policies, business outcomes, compatibility metadata, and final checkpoints.
- Deterministic Playwright replay with no LLM decision calls.
- Structured result taxonomy: `success`, `business_outcome`, or debuggable `failure`.
- Independent domain/route/action allowlist and conservative risk floor that the model cannot lower.
- JSONL evidence, failure screenshots, parameterized artifacts, and recursive redaction.
- Real same-session human handoff through a local operator console, explicit controller ownership, recorded manual actions, and bounded session-recovery restart.
- Live-browser integration tests for success, not-found, access denied, session recovery, and control transfer.

## Architecture

```mermaid
flowchart LR
    Request["Goal + target + example inputs"] --> Discovery["DiscoveryEngine"]
    Discovery --> Model["DecisionModel"]
    Discovery --> Policy["PolicyEngine"]
    Discovery --> Surface["SurfaceAdapter"]
    Discovery --> Compiler["Artifact compiler"]
    Compiler --> Artifact["Capability JSON"]

    Invocation["Artifact + invocation inputs"] --> Replay["ReplayEngine (no LLM)"]
    Artifact --> Replay
    Replay --> Policy
    Replay --> Surface

    Discovery --> Handoff["Operator console"]
    Replay --> Handoff
    Handoff --> Surface

    Discovery --> Evidence["Redacted JSONL + screenshots"]
    Replay --> Evidence
```

`SurfaceAdapter` is the important seam. The engines and artifact contract do not depend directly on Playwright; the current `PlaywrightSurface` maps semantic targets and actions to a web page. A desktop adapter could map the same accessible/text/coordinate strategies to an OS accessibility API without changing replay orchestration.

## Setup

Requirements: Node.js 22+ and npm.

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

An API key is only required for a genuine discovery run:

```dotenv
OPENAI_API_KEY=your_key_here
OPENAI_MODEL=gpt-5.1
```

The provider uses the Responses API with `store: false`, image input, and a strict Zod structured-output schema. The default is `gpt-5.1`, which was verified with this project, and remains configurable rather than embedded in an artifact. See the [official OpenAI model documentation](https://developers.openai.com/api/docs/models) for currently available models.

No real credentials or PII are used. All people, member numbers, accounts, and balances in the bundled app are synthetic.

## Exact demo path

### 1. Run genuine LLM discovery

The command starts the local app automatically, opens a real Chromium session, and writes both run evidence and a draft capability:

```bash
npm run discover -- \
  --goal "Look up the supplied member and return their current savings balance" \
  --input member_id=10001 \
  --output savings_balance:money \
  --evidence-dir evidence/live
```

Expected generated artifact:

```text
artifacts/generated/heritage-get_savings_balance.v1.0.0.json
```

The artifact is `draft` because model discovery and production approval are distinct concerns. Inspect it before replaying it.

### 2. Replay the discovered artifact without an LLM

```bash
npm run replay -- \
  --artifact artifacts/generated/heritage-get_savings_balance.v1.0.0.json \
  --input member_id=30003
```

Replay does not instantiate or call `DecisionModel`. It loads and validates the JSON contract, resolves parameters, applies policy, executes steps, verifies the final checkpoint, and returns typed outputs.

### Offline path without a model key

The checked-in example artifact lets reviewers exercise replay immediately:

```bash
npm run demo:offline
```

This performs two browser runs: a successful balance lookup and a `MEMBER_NOT_FOUND` business outcome.

Individual examples:

```bash
npm run replay -- --input member_id=10001
npm run replay -- --input member_id=55555
npm run replay -- --input member_id=10002
npm run replay -- --input member_id=90001 --no-handoff
```

The expected classifications are success, `MEMBER_NOT_FOUND`, `ACCESS_DENIED`, and a recoverable `session_expired` failure, respectively. Use `--headed` to watch the browser. Omitting `--no-handoff` routes session expiry to the operator console instead.

### Human handoff and recovery demo

This injects one session expiry into an otherwise successful replay:

```bash
npm run replay -- --input member_id=10001 --expire-session-once --headed
```

When the run pauses:

1. Open `http://127.0.0.1:4311`.
2. Claim the session with an operator name.
3. Click **Simulate Operator Sign-In** on the live screenshot.
4. Select **I completed the step**.

The browser page is not recreated. After control returns, replay restarts from its first safe boundary and completes. Control transfers and manual actions are written to the same run log.

## Results and errors

Success returns declared typed outputs:

```json
{
  "status": "success",
  "outputs": {
    "savings_balance": { "amount": "1842.53", "currency": "USD" }
  }
}
```

Known application states are caller-visible outcomes rather than crashes:

```json
{
  "status": "business_outcome",
  "code": "MEMBER_NOT_FOUND",
  "outputs": {}
}
```

Failures include category, step, expected/observed state where available, recoverability, and evidence references. Runtime values are returned to the authorized caller but redacted in persisted result files and logs.

## Evidence

See [`evidence/`](evidence/README.md) for the saved example artifact, checked-in outcome/failure examples, and a genuine `gpt-5.1` discovery followed by deterministic replay of its learned artifact for a different input. Fixture and live evidence are labeled separately.

## Tests

```bash
npm run typecheck
npm test
```

The suite launches real Chromium instances and local HTTP listeners. Current coverage focuses on the load-bearing boundaries: artifact compilation, schema validation, policy/risk enforcement, redaction, result classification, deterministic replay, session recovery, and same-session control transfer.

## Repository map

```text
src/app/          synthetic legacy banking surface
src/schemas/      artifact, policy, result, and evidence contracts
src/surfaces/     generic surface contract + Playwright implementation
src/discovery/    model provider, app profile, artifact compiler
src/engine/       discovery and deterministic replay engines
src/handoff/      same-session operator console
src/core/         policy, redaction, evidence, inputs, templates, errors
artifacts/        reviewable example capability
evidence/         saved artifact and run evidence
tests/            unit and live-browser integration tests
```

Design rationale and explicit cuts are in [REPORT.md](REPORT.md).
