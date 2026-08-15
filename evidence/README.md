# Evidence index

All application records are synthetic. Persisted results and JSONL events are redacted; screenshots are explicitly marked unredacted and are safe only for this synthetic target.

## Saved artifact

- [`example-artifact.json`](example-artifact.json) — approved, typed, parameterized capability used by deterministic replay.

## Checked-in replay runs

- `examples/replay-2026-08-14T18-29-09-467Z-dc18bf0e/` — successful deterministic replay with a redacted persisted output.
- `examples/replay-2026-08-14T18-29-21-368Z-8e4ceb28/` — deterministic replay returning `MEMBER_NOT_FOUND` as a business outcome.
- `examples/replay-2026-08-14T18-34-57-029Z-ebd1dfc6/` — recoverable `session_expired` failure with a screenshot, generated with handoff deliberately disabled.

The logs record policy decisions, action attempts, successful locator strategies, URLs with member paths redacted, checkpoint/outcome decisions, and the final structured result.

Reproduce the failure-only path with:

```bash
npm run replay -- --input member_id=90001 --no-handoff
```

## Genuine discovery and learned-artifact replay

- [`live/discovery-2026-08-14T19-05-48-982Z-cf5ec414/`](live/discovery-2026-08-14T19-05-48-982Z-cf5ec414/) — genuine `gpt-5.1` observe-decide-act run for member `10001`, including redacted events, screenshots, result, and the learned draft artifact.
- [`live/replay-2026-08-14T19-06-18-108Z-ac4b2d53/`](live/replay-2026-08-14T19-06-18-108Z-ac4b2d53/) — deterministic replay of that exact learned artifact for a different member, `30003`, returning `USD 7004.11` without model decisions.

Reproduce the discovery with:

```bash
npm run discover -- \
  --goal "Look up the supplied member and return their current savings balance" \
  --input member_id=10001 \
  --output savings_balance:money \
  --evidence-dir evidence/live
```

The generated directory contains `events.jsonl`, step screenshots, `result.json`, and a copy of the compiled capability artifact. Local failed/troubleshooting runs are intentionally ignored by Git; the two reviewed directories above are the publishable live pair.

Human-handoff behavior is exercised by `tests/handoff.integration.test.ts`; the test records automation-to-human-to-automation transitions and a manual action in the same browser session.
