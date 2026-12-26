# Examples

- `t3-thread.json`: a saved `t3 thread show --json` fixture. Import it with `receipt import-t3 --input examples/t3-thread.json --out /tmp/t3-receipt`.
- `sample-receipt/`: a real receipt generated from a temp repo. Open `receipt.html` or `receipt.md`. Verify it with `receipt verify examples/sample-receipt/receipt.json`. Replay will not work because the temp repo is gone. Generate a fresh receipt in your own repo to replay.
- `sample-results/`: a Taskrun run and leaderboard. Open `leaderboard.html` or `leaderboard.md`. The receipt is in `<runId>/receipt/<receiptId>/`.

## Generate your own

Receipt:

```sh
cd /path/to/repo
receipt init --task "fix the flaky retry test" --repo . --base HEAD --harness codex --model gpt-6-luna
receipt run -- bun test
receipt test -- bun test
receipt diff
receipt finish --status completed --summary "tests pass"
ID=$(cat .receipt/current)
receipt badge ".receipt/$ID/receipt.json"
receipt replay ".receipt/$ID/receipt.json"
```

Taskrun:

```sh
taskrun run --task tasks/lumiterm-add-feature.yaml --harness codex --model gpt-6-luna --repeat 3
taskrun report results --format html --out results/leaderboard.html
```

T3 Code:

```sh
receipt import-t3 --thread <thread-id> --out .receipt
```

The sample receipt and sample results were generated from a temporary git repo, so their `task.repo` and `cwd` point at temp paths. The receipts are self-contained and verify on their own.
