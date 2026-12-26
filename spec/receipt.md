# Receipt spec

A receipt is a verifiable record of one agent session. It ties the task prompt, the agent and model, every recorded command, the diff, the tests, screenshots, token usage, and cost to one canonical JSON document.

The JSON Schema is in [receipt.schema.json](./receipt.schema.json).

## Directory layout

```
.receipt/<id>/
  session.json
  events.jsonl
  artifacts/
    <sha256>-<name>
  status.json
  receipt.json
  receipt.md
  receipt.html
  badge.svg
  replay.json
```

- `session.json` holds the task, agent, cwd, title, and optional tty.
- `events.jsonl` is the append-only event log.
- `artifacts/` holds content-addressed files. The file name starts with the sha256 of the bytes.
- `status.json` is the live status for Agentbar and other readers.
- `receipt.json` is the finished receipt.
- `receipt.md` and `receipt.html` are renderings.
- `badge.svg` is the README badge.
- `replay.json` is the last replay result.

The `.receipt/current` file holds the id of the active receipt in that repo.

## Receipt JSON

A receipt has `schemaVersion: 1`, `id`, `createdAt`, `task`, `agent`, `events`, `summary`, `artifacts`, and `hash`.

`task` has `prompt`, `repo`, and `baseCommit`. `agent` has `harness`, `model`, optional `reasoningEffort`, and optional `sessionId`.

`events` is ordered. The first event is `session_start`. The last event is `session_end`.

## Events

- `session_start`: `cwd`, `task`, `agent`.
- `prompt`: `text`.
- `command`: `argv`, `cwd`, `exitCode`, `durationMs`, `stdout`, `stderr`.
- `test`: `argv`, `cwd`, `exitCode`, `passed`, `failed`, `skipped`, `durationMs`, `output`.
- `diff`: `baseCommit`, `headCommit`, `filesChanged`, `insertions`, `deletions`, `patch`.
- `screenshot`: `file`, `width`, `height`, `media` (`image` or `video`).
- `note`: `role` (`agent` or `user`), `text`.
- `token_usage`: `input`, `output`, `cacheRead`, `cacheWrite`, `reasoning`, `costUsd`.
- `wait`: `reason`. Sets `status.json` to `waiting` and `needsYou: true`.
- `resume`: clears `needsYou` and sets `status.json` to `running`.
- `session_end`: `status` (`completed`, `failed`, or `aborted`), `summary`.

Every event has `kind` and `at` (ISO 8601).

## Summary

The summary is derived from the events, not typed by hand.

- `status` and `finalSummary` come from the last `session_end`.
- `durationMs` is the time from the first event to the last event.
- `commands` is the number of `command` events.
- `tests` sums `passed`, `failed`, and `skipped` across `test` events.
- `diff` is the last `diff` event, or zeros.
- `tokens` sums `token_usage` events, or `null` when none exist.
- `costUsd` sums non-null `costUsd` values, or `null` when none exist.
- `screenshots` is the number of `screenshot` events.

## Hash and verification

The hash is the sha256 of the canonical JSON of the receipt without the `hash` field. Canonical JSON sorts object keys recursively, keeps array order, and drops `undefined` object values.

`receipt verify` checks:

1. The receipt matches the schema shape.
2. The hash matches the recomputed hash.
3. The summary matches the summary derived from the events.
4. The artifacts list matches the artifacts referenced by the events.
5. The first event is `session_start` and its task and agent match the top-level fields.
6. The last event is `session_end`.
7. If `events.jsonl` exists, it matches `events`.
8. Every artifact exists, stays under `artifacts/`, and matches its sha256 and byte count.

The hash is tamper-evident, not a signature. It proves the receipt was not changed after the hash was attached. Rerunning the commands with `receipt replay` and checking the artifacts is the proof of behavior.

## Status file

`status.json` is written on every event:

```json
{
  "id": "receipt id",
  "title": "short title",
  "state": "running",
  "needsYou": false,
  "updatedAt": "2026-12-25T00:00:00.000Z",
  "cwd": "/path/to/repo",
  "tty": "/dev/ttys001",
  "repo": "owner/name",
  "summary": "optional"
}
```

`state` is `running`, `waiting`, `done`, `failed`, or `aborted`. Agentbar reads this file.

## Badge

`receipt badge <receipt.json>` writes `badge.svg` and `receipt.html` next to the receipt and prints a Markdown snippet:

```md
[![receipt](badge.svg)](receipt.html)
```

The badge text is `verified`, `failed`, or `invalid`, followed by the test count and cost when known. A verified receipt with no failed tests is green. A failed or invalid receipt is red.

## HTML page

`receipt render <receipt.json> --html` writes a standalone page with the summary, task, agent, timeline, artifacts, and embedded screenshots. The page shows `verified`, `unverified`, or `not checked`.

## Replay

`receipt replay <receipt.json>` verifies the receipt, creates a fresh git worktree at the base commit, applies the last `diff` patch, and reruns every `command` and `test` event in order.

For each step it compares the exit code and the output hash. The output hash is the stdout artifact for a command and the combined stdout and stderr artifact for a test. The result is written to `replay.json`. The command exits non-zero when any step mismatches.

## T3 Code adapter

`receipt import-t3 --thread <id>` runs `t3 thread show <id> --json --messages 1000` and converts the thread into a receipt. `--input <file>` reads a saved JSON file instead.

The adapter records the thread id as the session id, the provider and model as the agent model, the first user message as the prompt, the remaining user and assistant messages as notes, and token usage when the thread includes it. A completed thread becomes `completed`. A failed thread becomes `failed`. A cancelled or stopped thread becomes `aborted`. A thread that is still running or waiting becomes `aborted` with a summary that says it was imported while still in progress.

## CLI

```sh
receipt init --task <text|file> --repo <path> --base <ref> --harness <name> --model <id>
receipt run -- <command...>
receipt test -- <command...>
receipt diff
receipt shot <path>
receipt shot --out <path> -- <command...>
receipt note --role agent|user --message <text>
receipt token --input N --output N [--cost <usd>]
receipt wait --reason <text>
receipt resume
receipt finish --status completed|failed|aborted --summary <text>
receipt verify <receipt.json|dir>
receipt render <receipt.json|dir> [--html] [--out <file>]
receipt badge <receipt.json|dir>
receipt replay <receipt.json|dir> [--keep]
receipt import-t3 --thread <id> | --input <file>
```

Every recording command accepts `--receipt <dir>` or `--receipt-root <dir>` to pick a receipt other than the active one in `.receipt/current`.

## Limits

- The receipt records what the CLI is told. It does not inspect the agent's internal state.
- Token and cost fields are `null` when the harness does not report them.
- Replay applies the last diff patch. It does not reconstruct the agent's full filesystem.
- The hash is not a signature.
