import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { importT3Thread, parseT3ThreadShow, verifyReceipt } from "../src/index.ts";
import { cleanupTempDirs, makeTempDir } from "./helpers.ts";

afterEach(cleanupTempDirs);

const fixture = resolve(import.meta.dir, "../../../examples/t3-thread.json");

describe("t3 adapter", () => {
  test("imports a completed thread into a verifiable receipt", async () => {
    const outDir = await makeTempDir("t3-out-");
    const receipt = await importT3Thread({
      inputPath: fixture,
      outDir,
      now: "2026-12-25T00:00:00.000Z",
    });
    expect(receipt.agent.harness).toBe("t3code");
    expect(receipt.agent.model).toBe("codex/gpt-6-luna");
    expect(receipt.agent.sessionId).toBe("thread-123");
    expect(receipt.summary.status).toBe("completed");
    expect(receipt.summary.finalSummary).toContain("The retry test passes 20/20.");
    expect(receipt.summary.tokens).toEqual({
      input: 1200,
      output: 340,
      cacheRead: 200,
      cacheWrite: 0,
      reasoning: 80,
    });
    expect(receipt.summary.costUsd).toBe(0.12);
    const kinds = receipt.events.map((event) => event.kind);
    expect(kinds).toContain("session_start");
    expect(kinds).toContain("prompt");
    expect(kinds).toContain("note");
    expect(kinds).toContain("token_usage");
    expect(kinds).toContain("session_end");
    const verified = await verifyReceipt(join(outDir, receipt.id, "receipt.json"));
    expect(verified.ok).toBe(true);
    expect(existsSync(join(outDir, receipt.id, "receipt.md"))).toBe(true);
    const status = JSON.parse(await readFile(join(outDir, receipt.id, "status.json"), "utf8")) as {
      state: string;
    };
    expect(status.state).toBe("done");
  });

  test("marks an in-progress thread as aborted with a clear summary", async () => {
    const outDir = await makeTempDir("t3-out-");
    const inputPath = join(outDir, "running.json");
    await writeFile(
      inputPath,
      JSON.stringify({
        thread: {
          threadId: "thread-running",
          title: "Still working",
          status: "running",
          providerInstanceId: "codex",
          model: "gpt-6-luna",
        },
        messages: [
          { role: "user", text: "Do the thing" },
          { role: "assistant", text: "Working on it." },
        ],
        error: null,
      }),
    );
    const receipt = await importT3Thread({
      inputPath,
      outDir,
      now: "2026-12-25T00:00:00.000Z",
    });
    expect(receipt.summary.status).toBe("aborted");
    expect(
      receipt.summary.finalSummary.startsWith("Imported while the T3 Code thread was still running."),
    ).toBe(true);
  });

  test("rejects invalid thread JSON", () => {
    expect(() => parseT3ThreadShow({})).toThrow();
    expect(() => parseT3ThreadShow({ thread: { threadId: "x" }, messages: "nope" })).toThrow();
  });
});
