import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  finishReceipt,
  initReceipt,
  recordCommand,
  recordDiff,
  recordTest,
  replayReceipt,
} from "../src/index.ts";
import { cleanupTempDirs, makeRepo, makeTempDir } from "./helpers.ts";

afterEach(cleanupTempDirs);

describe("replay", () => {
  test("replays a receipt with a diff patch and matching output", async () => {
    const { dir, base } = await makeRepo();
    const receiptRoot = await makeTempDir("replay-root-");
    const now = "2026-12-25T00:00:00.000Z";
    const session = await initReceipt({
      task: { prompt: "replay me", repo: ".", baseCommit: base },
      agent: { harness: "codex", model: "gpt-6-luna" },
      cwd: dir,
      receiptRoot,
      now,
    });
    await writeFile(join(dir, "hello.txt"), "hello world\n");
    await recordDiff(session, { baseCommit: base });
    await recordCommand(session, { argv: ["sh", "-c", "cat hello.txt"] });
    await recordTest(session, { argv: ["sh", "-c", "grep -q 'hello world' hello.txt"] });
    await finishReceipt(session, { status: "completed", summary: "done", now });

    const result = await replayReceipt(join(session.dir, "receipt.json"));
    expect(result.ok).toBe(true);
    expect(result.steps.length).toBe(2);
    expect(result.steps.every((step) => step.exitCodeMatch && step.outputMatch)).toBe(true);
    expect(existsSync(join(session.dir, "replay.json"))).toBe(true);
  });

  test("reports an output mismatch", async () => {
    const { dir, base } = await makeRepo();
    const receiptRoot = await makeTempDir("replay-root-");
    const now = "2026-12-25T00:00:00.000Z";
    const session = await initReceipt({
      task: { prompt: "replay me", repo: ".", baseCommit: base },
      agent: { harness: "codex", model: "gpt-6-luna" },
      cwd: dir,
      receiptRoot,
      now,
    });
    await recordCommand(session, { argv: ["sh", "-c", "date +%s%N"] });
    await finishReceipt(session, { status: "completed", summary: "done", now });

    const result = await replayReceipt(join(session.dir, "receipt.json"));
    expect(result.ok).toBe(false);
    expect(result.steps.length).toBe(1);
    expect(result.steps[0]?.outputMatch).toBe(false);
  });
});
