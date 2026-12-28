# agentproof

Proof for agent work. Green mocked tests do not prove the user experience. A receipt does.

Three tools, one receipt format:

- **Receipt**: a CLI and spec that turns one agent session into a verifiable receipt. Commands, diff, tests, screenshots, tokens, cost, model, and harness. JSON, Markdown, HTML, and a badge.
- **Taskrun**: a reproducible benchmark of coding agents on real tasks, built on Receipt. A task file, a runner, a results table, and a leaderboard.
- **Muster**: a macOS menu bar app that shows every agent session on your machine and which one needs you. Terminal processes, T3 Code threads, and Receipt sessions.

![Receipt](docs/receipt.png)

## Receipt

A receipt is one JSON file with a hash, a timeline, and artifacts. `receipt verify` checks the hash, the event log, and every artifact. `receipt replay` creates a fresh worktree at the base commit, applies the recorded diff, and reruns every command and test. `receipt badge` writes a badge and an HTML page. `receipt import-t3` converts a T3 Code thread.

The HTML page is a standalone proof document: a verified seal, a ledger of duration, commands, tests, diff, tokens, and cost, a timeline, artifacts, and a copyable verify command. It adapts to light and dark and prints cleanly.

`receipt wrap` runs a command inside a receipt, records the command, the diff, and an optional test, then writes the proof page. The example in `examples/real-session/` is a real wrapped session: one command, one diff, one passing test.

![Receipt dark](docs/receipt-dark.png)

### Quickstart

Install the workspace dependencies once:

```sh
cd agentproof
bun install
```

Run the CLI with `bun run packages/receipt/src/cli.ts`, or link it with `bun link` and use `receipt`.

```sh
receipt init --task "fix the flaky retry test" --repo . --base HEAD \
  --harness codex --model gpt-6-luna

receipt wrap --task "fix the flaky retry test" --repo . --base HEAD \
  --harness codex --model gpt-6-luna --test "bun test" -- <agent command>

receipt run -- bun test
receipt test -- bun test
receipt diff
receipt note --role agent --message "Fixed the retry race in src/retry.ts"
receipt token --input 1200 --output 340 --cost 0.12
receipt finish --status completed --summary "Retry test passes 20/20"

ID=$(cat .receipt/current)
receipt verify ".receipt/$ID/receipt.json"
receipt render ".receipt/$ID/receipt.json" --html --out ".receipt/$ID/receipt.html"
receipt badge ".receipt/$ID/receipt.json"
receipt replay ".receipt/$ID/receipt.json"
```

The receipt directory:

```
.receipt/<id>/
  session.json
  events.jsonl
  artifacts/
  status.json
  receipt.json
  receipt.md
  receipt.html
  badge.svg
  replay.json
```

### Try it

```sh
receipt demo --out /tmp/receipt-demo
receipt list
receipt open
```

`receipt demo` writes a complete example receipt and opens the proof page. `receipt list` prints every session under `~/.receipt/sessions` and `.receipt/`. `receipt open` opens the newest receipt's HTML page.

### GitHub Action

`packages/receipt/action.yml` verifies receipts in CI. The workflow in `.github/workflows/verify-receipts.yml` verifies the example session, every Taskrun receipt, and any `.receipt` directory on each pull request and push to `main`.

## Taskrun

Taskrun runs a coding agent on a real task, grades the result, and writes a receipt. The leaderboard ranks models by pass rate, then median time, and shows a task matrix so you can see which model passes which task.

Repeated runs report pass^k: the share of runs that pass all k repeats, so a model that passes once in three scores lower than one that passes three times. Every run writes a manifest with the task hash, base commit, model, harness version, OS, and Node version. `taskrun compare` renders a Markdown, JSON, or HTML diff between two result sets.

![Taskrun leaderboard](docs/leaderboard.png)

```sh
taskrun run --task tasks/lumiterm-add-feature.yaml \
  --harness codex --model gpt-6-luna --repeat 3

taskrun report results --format markdown
taskrun report results --format json
taskrun report results --format html --out results/leaderboard.html
taskrun compare results/baseline results/candidate --format html --out results/compare.html
```

A task file:

```yaml
id: lumiterm-add-feature
title: add reopen-closed-tab to LumiTerm
repo: ~/Developer/GitHub/Lumi-Term
baseCommit: f6b4ba01e86770cb473a63d7ec3fa44ead85b85c
prompt: Add a Cmd+Shift+T shortcut that reopens the most recently closed tab.
pass:
  kind: command
  argv: ["cargo", "test"]
  expectedExitCode: 0
timeoutSeconds: 900
```

Harnesses: `generic` (with `--agent-cmd`), `codex`, `opencode`, and `t3`. The `generic` harness runs `sh -c <agent-cmd>` with `TASKRUN_PROMPT` set to the prompt.

The leaderboard has a standings table, a task matrix, a runs table with receipt links, and a "Run your own" block. It adapts to light and dark. The real leaderboard in `examples/real-results/` runs the five tasks across three models with three repeats each.

![Taskrun leaderboard light](docs/leaderboard-light.png)

## Muster

Muster is the inbox for every coding agent on your Mac. Agents are grouped into Needs attention, Working, Idle, and Settled, with a search field at the top and a Jump hint on the hovered row. The empty state is a quiet standby screen with one action.

The app is Muster. The native app source is in `apps/muster`. The package, target, and binary are still named Agentbar.

Muster sends a notification when an agent flips to waiting, with Jump and Snooze actions. Right-click a row to snooze it for 15 minutes or an hour, or settle it into a collapsed section.

![Muster](docs/agentbar.png)

```sh
cd packages/agentbar
swift run Agentbar
```

Muster reads:

- Terminal agent processes: `aider`, `claude`, `codex`, `droid`, `gemini`, `opencode`.
- T3 Code threads from `t3 thread list --json`.
- Receipt status files from `~/.receipt/sessions`, `~/.capy/receipts`, and any roots in `~/.config/agentbar/config.json`:

```json
{
  "receiptRoots": ["/Users/ryan/Developer/GitHub/Lumi-Term/.receipt"]
}
```

Click a row to focus the terminal tab by TTY, open the T3 Code thread, or open the receipt. A waiting Receipt session appears under Needs attention with its title and repo, and Jump opens its `receipt.html` proof page. No network, no account, no telemetry.

![Muster empty](docs/agentbar-empty.png)

## T3 Code

```sh
receipt import-t3 --thread <thread-id> --out .receipt
receipt import-t3 --input examples/t3-thread.json --out /tmp/t3-receipt
```

The adapter reads `t3 thread show <id> --json --messages 1000`. If the T3 Code server is not running, save the JSON with `--input`.

## Repo layout

```
agentproof/
  spec/
    receipt.schema.json
    receipt.md
  packages/
    receipt/
      src/
        types.ts
        canonical.ts
        store.ts
        recorder.ts
        render.ts
        verify.ts
        badge.ts
        replay.ts
        ui.ts
        cli.ts
        adapters/
          git.ts
          process.ts
          t3.ts
      test/
    taskrun/
      src/
        types.ts
        task.ts
        grade.ts
        runner.ts
        report.ts
        compare.ts
        cli.ts
        adapters/
          agent.ts
          worktree.ts
      test/
    agentbar/
      Sources/Agentbar/
        AgentbarApp.swift
        MenuBarView.swift
        Models/
          AgentSession.swift
        Sources/
          ProcessSource.swift
          ReceiptSource.swift
          SessionSource.swift
          SessionStore.swift
          T3CodeSource.swift
        Actions/
          FocusTerminal.swift
          OpenT3Thread.swift
          ReceiptAction.swift
          SessionActions.swift
      Tests/AgentbarTests/
  apps/
    muster/
      Sources/Agentbar/
      Resources/
      scripts/
  tasks/
  examples/
  docs/
  .github/workflows/verify-receipts.yml
```

## Tests

```sh
bun test
bun run typecheck
cd packages/agentbar && swift test
```

The suite covers canonical JSON and hashing, the receipt recorder, verification and tamper checks, Markdown and HTML rendering, the badge, replay, the T3 Code adapter, Taskrun task loading, running, grading, standings, the task matrix, reports, comparison, and the Muster parsers and merge logic.

## Status

Receipt, Taskrun, and Muster are built and tested. The five Taskrun tasks have run across three models with three repeats each: gpt-5.6-luna leads at 93% pass rate and 80% pass all three repeats, gpt-6-luna is at 73% and 60%, and google/gemini-3.1-flash-lite is at 60% and 60%. Receipt has a real wrapped session, and Muster shows Receipt sessions next to terminal and T3 Code sessions. Next: use Muster for a week, then pick the one with the most pull.
