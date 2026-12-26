import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  finishReceipt,
  initReceipt,
  recordCommand,
  recordDiff,
  recordNote,
  recordScreenshot,
  recordTest,
  recordTokenUsage,
  resume,
  verifyReceipt,
  waitForUser,
} from "../src/index.ts";
import { cleanupTempDirs, makeRepo, makeTempDir, PNG_1X1_BASE64 } from "./helpers.ts";

afterEach(cleanupTempDirs);

describe("recorder", () => {
  test("records a full session and verifies it", async () => {
    const { dir, base } = await makeRepo();
    const receiptRoot = await makeTempDir("receipt-root-");
    const now = "2026-12-25T00:00:00.000Z";
    const session = await initReceipt({
      task: { prompt: "say hello", repo: ".", baseCommit: base },
      agent: { harness: "codex", model: "gpt-6-luna" },
      cwd: dir,
      receiptRoot,
      title: "hello test",
      tty: "/dev/ttys001",
      now,
    });

    expect(session.id.length).toBeGreaterThan(0);
    expect(existsSync(join(session.dir, "session.json"))).toBe(true);
    expect(existsSync(join(session.dir, "events.jsonl"))).toBe(true);
    expect(existsSync(join(session.dir, "status.json"))).toBe(true);
    expect((await readFile(join(receiptRoot, "current"), "utf8")).trim()).toBe(session.id);

    const statusRunning = JSON.parse(await readFile(join(session.dir, "status.json"), "utf8")) as {
      state: string;
      needsYou: boolean;
      tty: string;
    };
    expect(statusRunning.state).toBe("running");
    expect(statusRunning.needsYou).toBe(false);
    expect(statusRunning.tty).toBe("/dev/ttys001");

    const command = await recordCommand(session, { argv: ["sh", "-c", "echo hello"] });
    expect(command.exitCode).toBe(0);
    expect(new TextDecoder().decode(await session.readArtifact(command.stdout))).toBe("hello\n");

    const testEvent = await recordTest(session, {
      argv: ["sh", "-c", "echo '3 passed, 0 failed'"],
    });
    expect(testEvent.passed).toBe(3);
    expect(testEvent.failed).toBe(0);
    expect(testEvent.skipped).toBe(0);

    await writeFile(join(dir, "hello.txt"), "hello world\n");
    const diff = await recordDiff(session, { baseCommit: base });
    expect(diff.filesChanged).toBe(1);
    expect(diff.insertions).toBe(1);
    expect(diff.deletions).toBe(1);
    expect(new TextDecoder().decode(await session.readArtifact(diff.patch))).toContain("hello world");

    const pngPath = join(dir, "shot.png");
    await writeFile(pngPath, Buffer.from(PNG_1X1_BASE64, "base64"));
    const shot = await recordScreenshot(session, { path: pngPath });
    expect(shot.width).toBe(1);
    expect(shot.height).toBe(1);
    expect(shot.media).toBe("image");

    await recordNote(session, { role: "agent", text: "changed hello" });
    await recordTokenUsage(session, { input: 100, output: 50, costUsd: 0.12 });

    await waitForUser(session, "need input");
    const statusWaiting = JSON.parse(await readFile(join(session.dir, "status.json"), "utf8")) as {
      state: string;
      needsYou: boolean;
    };
    expect(statusWaiting.state).toBe("waiting");
    expect(statusWaiting.needsYou).toBe(true);

    await resume(session);
    const statusResumed = JSON.parse(await readFile(join(session.dir, "status.json"), "utf8")) as {
      state: string;
      needsYou: boolean;
    };
    expect(statusResumed.state).toBe("running");
    expect(statusResumed.needsYou).toBe(false);

    const receipt = await finishReceipt(session, {
      status: "completed",
      summary: "hello world",
      now,
    });
    expect(receipt.summary.status).toBe("completed");
    expect(receipt.summary.commands).toBe(1);
    expect(receipt.summary.tests).toEqual({ passed: 3, failed: 0, skipped: 0 });
    expect(receipt.summary.diff).toEqual({ filesChanged: 1, insertions: 1, deletions: 1 });
    expect(receipt.summary.tokens).toEqual({
      input: 100,
      output: 50,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
    });
    expect(receipt.summary.costUsd).toBe(0.12);
    expect(receipt.summary.screenshots).toBe(1);
    expect(receipt.summary.finalSummary).toBe("hello world");
    expect(receipt.summary.durationMs).toBe(0);
    expect(existsSync(join(session.dir, "receipt.json"))).toBe(true);
    expect(existsSync(join(session.dir, "receipt.md"))).toBe(true);

    const verified = await verifyReceipt(join(session.dir, "receipt.json"));
    expect(verified.ok).toBe(true);

    const statusDone = JSON.parse(await readFile(join(session.dir, "status.json"), "utf8")) as {
      state: string;
      needsYou: boolean;
    };
    expect(statusDone.state).toBe("done");
    expect(statusDone.needsYou).toBe(false);
  });
});
