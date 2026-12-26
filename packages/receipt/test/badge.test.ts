import { afterEach, describe, expect, test } from "bun:test";
import {
  badgeText,
  finishReceipt,
  initReceipt,
  recordTest,
  recordTokenUsage,
  renderBadge,
} from "../src/index.ts";
import { cleanupTempDirs, makeRepo, makeTempDir } from "./helpers.ts";

afterEach(cleanupTempDirs);

async function makeReceipt(options: { tests?: boolean; fail?: boolean; cost?: number } = {}) {
  const { dir, base } = await makeRepo();
  const receiptRoot = await makeTempDir("badge-root-");
  const now = "2026-12-25T00:00:00.000Z";
  const session = await initReceipt({
    task: { prompt: "badge me", repo: ".", baseCommit: base },
    agent: { harness: "codex", model: "gpt-6-luna" },
    cwd: dir,
    receiptRoot,
    now,
  });
  if (options.tests !== false) {
    if (options.fail === true) {
      await recordTest(session, { argv: ["sh", "-c", "echo '1 failed'; exit 1"] });
    } else {
      await recordTest(session, { argv: ["sh", "-c", "echo '3 passed, 0 failed'"] });
    }
  }
  if (options.cost !== undefined) {
    await recordTokenUsage(session, { input: 100, output: 50, costUsd: options.cost });
  }
  return finishReceipt(session, { status: "completed", summary: "done", now });
}

describe("badge", () => {
  test("renders a green verified badge with tests and cost", async () => {
    const receipt = await makeReceipt({ cost: 0.12 });
    expect(badgeText(receipt, true)).toBe("verified · 3 tests · $0.12");
    const svg = renderBadge(receipt, { verified: true });
    expect(svg).toContain("receipt");
    expect(svg).toContain("verified · 3 tests · $0.12");
    expect(svg).toContain("#2da44e");
  });

  test("renders a red invalid badge", async () => {
    const receipt = await makeReceipt({ cost: 0.12 });
    expect(badgeText(receipt, false)).toBe("invalid");
    const svg = renderBadge(receipt, { verified: false });
    expect(svg).toContain("invalid");
    expect(svg).toContain("#cf222e");
  });

  test("renders a red failed badge when tests fail", async () => {
    const receipt = await makeReceipt({ fail: true });
    expect(badgeText(receipt, true)).toBe("failed · 1 test");
    const svg = renderBadge(receipt, { verified: true });
    expect(svg).toContain("failed · 1 test");
    expect(svg).toContain("#cf222e");
  });

  test("renders verified with no tests or cost", async () => {
    const receipt = await makeReceipt({ tests: false });
    expect(badgeText(receipt, true)).toBe("verified");
  });
});
