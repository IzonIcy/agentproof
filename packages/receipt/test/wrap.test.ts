import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { verifyReceipt } from "../src/index.ts";
import { cleanupTempDirs, makeRepo, makeTempDir } from "./helpers.ts";

afterEach(cleanupTempDirs);

const cli = join(import.meta.dir, "..", "src", "cli.ts");

describe("wrap", () => {
  test("wraps a command, records the diff and test, and renders the proof", async () => {
    const { dir } = await makeRepo({ "value.txt": "before\n" });
    const receiptRoot = await makeTempDir("receipt-wrap-");
    const proc = Bun.spawn(
      [
        "bun",
        "run",
        cli,
        "wrap",
        "--task",
        "change value to after",
        "--repo",
        ".",
        "--base",
        "HEAD",
        "--harness",
        "other",
        "--model",
        "manual",
        "--test",
        "sh -c 'grep -q after value.txt && echo 1 passed, 0 failed'",
        "--receipt-root",
        receiptRoot,
        "--",
        "sh",
        "-c",
        "printf 'after\\n' > value.txt",
      ],
      { cwd: dir, stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("receipt");
    expect(stderr).toContain("exit 0");
    const id = (await readFile(join(receiptRoot, "current"), "utf8")).trim();
    const receiptDir = join(receiptRoot, id);
    expect(existsSync(join(receiptDir, "receipt.html"))).toBe(true);
    const result = await verifyReceipt(join(receiptDir, "receipt.json"));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.summary.status).toBe("completed");
      expect(result.receipt.summary.tests.passed).toBe(1);
      expect(result.receipt.summary.diff.filesChanged).toBe(1);
    }
  });
});
