import { afterEach, describe, expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  finishReceipt,
  initReceipt,
  recordCommand,
  verifyReceipt,
} from "../src/index.ts";
import { cleanupTempDirs, makeRepo, makeTempDir } from "./helpers.ts";

afterEach(cleanupTempDirs);

async function makeReceipt(): Promise<{
  session: Awaited<ReturnType<typeof initReceipt>>;
  stdoutPath: string;
  receiptJsonPath: string;
}> {
  const { dir, base } = await makeRepo();
  const receiptRoot = await makeTempDir("verify-root-");
  const now = "2026-12-25T00:00:00.000Z";
  const session = await initReceipt({
    task: { prompt: "verify me", repo: ".", baseCommit: base },
    agent: { harness: "codex", model: "gpt-6-luna" },
    cwd: dir,
    receiptRoot,
    now,
  });
  const command = await recordCommand(session, { argv: ["sh", "-c", "echo hello"] });
  await finishReceipt(session, { status: "completed", summary: "done", now });
  return {
    session,
    stdoutPath: join(session.dir, command.stdout.path),
    receiptJsonPath: join(session.dir, "receipt.json"),
  };
}

describe("verify", () => {
  test("accepts a valid receipt by file and by directory", async () => {
    const { session, receiptJsonPath } = await makeReceipt();
    const byFile = await verifyReceipt(receiptJsonPath);
    expect(byFile.ok).toBe(true);
    const byDir = await verifyReceipt(session.dir);
    expect(byDir.ok).toBe(true);
  });

  test("rejects a tampered summary", async () => {
    const { receiptJsonPath } = await makeReceipt();
    const raw = JSON.parse(await readFile(receiptJsonPath, "utf8")) as {
      summary: { commands: number };
    };
    raw.summary.commands = 99;
    await writeFile(receiptJsonPath, JSON.stringify(raw, null, 2));
    const result = await verifyReceipt(receiptJsonPath);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.code === "hash_mismatch")).toBe(true);
    }
  });

  test("rejects a tampered artifact", async () => {
    const { stdoutPath, receiptJsonPath } = await makeReceipt();
    const original = await readFile(stdoutPath, "utf8");
    await writeFile(stdoutPath, `${original}tampered`);
    const result = await verifyReceipt(receiptJsonPath);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.code === "artifact_hash")).toBe(true);
    }
  });

  test("rejects a missing artifact", async () => {
    const { stdoutPath, receiptJsonPath } = await makeReceipt();
    await rm(stdoutPath);
    const result = await verifyReceipt(receiptJsonPath);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.code === "artifact_missing")).toBe(true);
    }
  });

  test("rejects a tampered events log", async () => {
    const { session, receiptJsonPath } = await makeReceipt();
    const eventsPath = join(session.dir, "events.jsonl");
    const original = await readFile(eventsPath, "utf8");
    await writeFile(
      eventsPath,
      `${original}{"kind":"note","at":"2026-12-25T00:00:00.000Z","role":"agent","text":"tampered"}\n`,
    );
    const result = await verifyReceipt(receiptJsonPath);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.code === "events_log_mismatch")).toBe(true);
    }
  });
});
