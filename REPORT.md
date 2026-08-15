# Design Report

## 1. Architecture

The system is one TypeScript process with five explicit boundaries: `DecisionModel`, `DiscoveryEngine`, artifact compiler, `ReplayEngine`, and `SurfaceAdapter`. A separate `PolicyEngine` is called before every action, and `EvidenceLogger` observes both execution paths. The bundled Express application is only a target surface; no automation shortcut calls its routes or data directly.

Discovery observes the live surface through an accessibility snapshot, visible text, current URL/title, viewport, and screenshot. The model returns exactly one strict structured decision: act, complete, or escalate. The engine—not the model—checks the allowlist and effective risk, executes the action, and records the successful action. On completion, the compiler creates a parameterized draft capability and verifies its inferred final checkpoint against the still-live session. The raw transcript is evidence, never executable input.

Replay accepts an artifact plus invocation inputs and never constructs `DecisionModel`. It validates both, performs the fixed steps in order, evaluates business states after each action, verifies checkpoints, and returns a typed result. This hard separation makes cost, latency, and behavioral determinism properties of the production path rather than prompt aspirations.

I chose Playwright because it provides a real, debuggable vertical slice quickly, but the engine depends on `SurfaceAdapter`, not `Page`. The adapter owns observation, locator resolution, action mechanics, condition checks, screenshots, and lifecycle. The trade-off is that the current screenshot is a supporting perception signal; actions normally use accessibility/label/text targeting before CSS and coordinates. This is more robust than screenshot-only replay while retaining a coordinate escape hatch for hostile surfaces.

The system is deliberately not split into services. Queues, distributed leases, and durable session workers would distract from the artifact/replay/control seams being evaluated and would not change their contracts.

## 2. Artifact schema

The JSON artifact is a versioned capability contract, not a macro. Top-level fields identify the capability/version/approval status and the compatible vendor, product, surface, versions, and route families. `inputs` and `outputs` are named typed records with descriptions, sensitivity flags, constraints, and money currency where relevant. Runtime member data appears only through templates such as `{{inputs.member_id}}`; compilation fails if an example input remains anywhere in the artifact.

Each step contains a stable ID, human-readable intent, typed action, ordered locator strategies, risk, timeout, retry policy, and pre/postconditions. Locator order expresses policy: accessible role/name first, then label or visible text, then a narrowly scoped CSS selector, and coordinates only as a last resort. `requireUnique` turns an ambiguous match into a failure instead of clicking the first convenient element. The successful strategy is logged, which helps measure fallback use and drift.

Business outcomes are declarative conditions separate from exceptions. In the example, `MEMBER_NOT_FOUND` and `ACCESS_DENIED` stop replay with a caller-useful outcome. The final checkpoint is also declarative and combines a canonicalized URL with a title/state assertion. Application profiles contribute known outcome detectors and compatibility metadata during compilation because one successful path cannot discover every legitimate error state.

Artifacts discovered by a model are `draft`; the checked-in fixture is explicitly `approved`. Approval enforcement is represented but not backed by a full review service in this slice.

## 3. Determinism & error handling

Replay follows serialized steps without model calls. Parameters are validated before a browser starts, templates resolve only declared inputs, and targets resolve strategies in a fixed order with uniqueness and visibility checks. Playwright supplies actionability waits; artifact timeouts and bounded retry policies add explicit behavior. After every action, the engine re-checks that the resulting origin and route remain allowlisted.

The result union has three terminal classes. `success` includes typed outputs. `business_outcome` includes a stable domain code and optional outputs. `failure` includes a category, message, failing step, expected/observed state when available, recoverability, and evidence. Categories distinguish invalid input, policy denial, missing/ambiguous target, timeout, checkpoint failure, session expiry, dialogs, application/model errors, and internal errors.

Known outcomes are checked before normal postconditions so a not-found page is not mislabeled “search button failed.” Recoverable action errors retry only when the artifact says they may. A session expiry escalates to a human and, after restoration, permits one restart from the first safe boundary; a second expiry stops rather than looping forever. Slow responses are tolerated by bounded waits. Validation and permission states are detected deliberately. Any failure attempts a screenshot and always preserves the redacted event stream.

UI drift is secondary in this stable-enterprise setting but still observable: locator fallback selection, target ambiguity, checkpoint failures, and accessibility-state hashes identify drift without silently adapting production behavior.

## 4. Heterogeneity & multi-tenant

`SurfaceAdapter` is the perception/action seam. A legacy web adapter could add frame traversal, OCR, or vendor-specific table semantics behind `observe`, `execute`, and `check`. A desktop adapter could map accessible strategies to Windows UI Automation or macOS AX elements and coordinate strategies to OS input. The artifact keeps semantic target intent plus ordered surface strategies; adapter-specific strategies may be added as versioned union members rather than leaking Playwright objects into artifacts.

At scale I would store one vendor/product/version capability as the base artifact, then apply reviewed tenant bindings: origin/route values, branding aliases, frame paths, and locator overrides keyed by step ID. Bindings should only specialize permitted fields; they should not replace risk, outputs, or checkpoint meaning. Resolution would select `base artifact + product version + tenant binding` and record their exact versions in every run.

Drift detection would combine a cheap entry fingerprint (title, route family, selected accessibility landmarks, vendor version text) with replay telemetry. A mismatched fingerprint would route to canary/manual review rather than automatically editing the artifact. Fallback use or checkpoint-failure rates aggregated by vendor version would identify when to create a new base version versus a tenant-only override. Promotion would be staged across representative tenants with rollback to the previous immutable artifact.

## 5. Escalation & handoff

Discovery can escalate explicitly; replay escalates for policy-gated risk, session expiry, an unexpected judgment dialog, or another state its handler recognizes. The intervention record carries run/capability/step, goal, reason, requested action, current URL, screenshot, timestamps, controller, claimant, and resolution.

The control state is explicit: `automation → none/pending → human/claimed → automation` (or `none` when declined). Automation awaits the intervention promise and does not issue actions while a human owns the session. The operator console is bound to loopback and operates the exact `PlaywrightSurface` instance: its screenshot is refreshed from the live page; clicks are mapped back to page coordinates; fills require a unique CSS control. Manual actions and controller transitions enter the same JSONL sequence. A post-action location check prevents a manual click from leaving the configured surface.

The session-recovery integration test proves the seam rather than mocking it: a human claim and click change the original browser page, return control, and replay resumes. A second integration test verifies the engine can restart safely after that restoration.

## 6. Safety

The configurable policy allowlists origins, route regexes, and action types, sets run/step limits, and defines handling for safe, reversible, risky, and irreversible actions. The model supplies a risk label but cannot lower the independent minimum-risk classifier: “Submit Account” requires a human even if labeled safe. Irreversible actions are blocked by default. Location is checked before navigation and after automated or manual actions.

Artifacts contain templates rather than invocation data. Recursive redaction covers configured sensitive keys, tokens, SSNs, long account-like numbers, member routes, and synthetic member IDs. Runtime outputs are returned to the caller but persisted under their declared output names so sensitive outputs are redacted. Evidence files use owner-only creation modes. The OpenAI provider sets `store: false`, and the example data is entirely synthetic.

The most important current limit is visual evidence: screenshots are marked `redacted: false`. They are safe here only because the app is synthetic. Discovery necessarily transmits its current screenshot/state to the configured model provider; a bank deployment would require contractual zero-data-retention controls, tenant-approved regional processing, strict view minimization, and auditable provider configuration. Production would also need pre-storage visual PII detection/masking, encrypted evidence storage, retention policy, per-tenant keys, and audit-controlled access. The local operator console needs real identity, TLS, CSRF protection, expiring control leases, and network isolation before production use.

## 7. Cuts

I cut distributed scheduling, durable browser workers, desktop automation, tenant-binding storage, automated artifact promotion, and a polished co-browsing UI. The operator console is intentionally minimal but its session/control mechanism is real. I also did not implement open-ended LLM recovery during replay because it weakens the central deterministic guarantee; a future bounded recovery could propose one policy-checked replacement step and always require review before artifact revision.

Next I would add visual evidence redaction and encrypted retention first, then authenticated expiring operator leases, immutable artifact review/promotion, trace/video capture, vendor/tenant override validation, and multi-run stability scoring. Desktop and OCR adapters would follow only after replay telemetry establishes which legacy surfaces need them.

The repository includes real replay and handoff evidence. A genuine LLM discovery run still requires an API key in the executing environment; the documented command writes it to `evidence/live`. That run must be performed and checked in before final submission—fixture decisions are intentionally not presented as model evidence.
