# Muster

The inbox for every coding agent on your Mac. A native menu bar popover that shows which agent needs you and which ones are running.

The app is Muster. The source folder, binary, and package are still named Agentbar.

![Muster](docs/agentbar.png)

## What it does

- Watches terminal agents: `claude`, `codex`, `opencode`, `gemini`, `droid`, `aider`, detected from the process table (`ps`) and their argv.
- Watches T3 Code threads from `~/.t3/userdata/statev2.sqlite`, when present.
- Agents are grouped into Needs attention and Working, with a search field at the top. The selected row shows a Jump hint.
- Sends a notification when an agent flips to waiting, with Jump and Snooze actions.
- Right-click a row to snooze it for 15 minutes or an hour, or settle it into a collapsed section.
- Click a row to jump to the terminal tab (Terminal.app and iTerm2 select the matching tty; other terminal apps activate) or to open the T3 Code thread (`t3code://app/chat/<environment>/<thread>`).
- The menu bar item shows `<n> need you · <n> running` with a vertical signal mark.

## Keyboard

- `↑` / `↓` move selection.
- `Return` opens the selected agent.
- `⌘F` or `/` focuses the search field.
- `Esc` clears the search first, then closes the panel.
- `⌘R` refreshes.
- `⌘Q` quits.

## States

- Loading: "Scanning for agents…" on the first poll.
- Empty: "All quiet" with an Open Terminal action.
- Error: "Couldn't scan running processes" with a Retry action.
- Populated: Needs attention and Working sections, with a search field and a Jump hint on the selected row. Snoozed and Settled sections are collapsed by default.

![Muster empty](docs/agentbar-empty.png)

## State heuristic

A session is `running` while its process subtree accumulates CPU time or it was just launched. It flips to `waiting` after 4.5 seconds without CPU movement, or immediately if the process is stopped. No hooks, no network, no telemetry.

## Build and run

```sh
./build.sh
open Muster.app
```

The bundle is signed ad hoc and has `LSUIElement` set, so it has no Dock icon.

## CLI helpers

- `Agentbar --dump` polls five times and prints detected sessions and states.
- `Agentbar --snapshot <path>` renders the panel from live data.
- `Agentbar --snapshot <path> --demo` renders the panel with sample data.
- `Agentbar --snapshot-hero <path>` renders the panel below the status item.
- `Agentbar --snapshot-status <path>` renders the status item text alone.
- `scripts/simulate.sh` starts four fake agents (two busy, two idle) for testing.

## Layout

- `Sources/Agentbar/ProcessWatcher.swift` process scan, agent detection, state tracking, terminal ancestry.
- `Sources/Agentbar/T3Watcher.swift` read-only T3 Code thread reader.
- `Sources/Agentbar/Jumper.swift` jump-to-terminal and jump-to-thread actions.
- `Sources/Agentbar/PopoverView.swift` SwiftUI panel: inbox list, search, rows, snooze and settle menus, loading, empty, and error states.
- `Sources/Agentbar/SessionOverrides.swift` local snooze and settle state, stored in UserDefaults.
- `Sources/Agentbar/AgentbarApp.swift` status item, panel lifecycle, polling, snapshot modes.
