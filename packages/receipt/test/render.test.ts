import { afterEach, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  finishReceipt,
  initReceipt,
  recordCommand,
  recordNote,
  recordScreenshot,
  recordTest,
  renderReceipt,
  renderReceiptHtml,
} from "../src/index.ts";
import { cleanupTempDirs, makeRepo, makeTempDir, PNG_1X1_BASE64 } from "./helpers.ts";

afterEach(cleanupTempDirs);

async function makeReceipt() {
  const { dir, base } = await makeRepo();
  const receiptRoot = await makeTempDir("render-root-");
  const now = "2026-12-25T00:00:00.000Z";
  const session = await initReceipt({
    task: { prompt: "render me", repo: ".", baseCommit: base },
    agent: { harness: "codex", model: "gpt-6-luna" },
    cwd: dir,
    receiptRoot,
    now,
  });
  await recordCommand(session, { argv: ["sh", "-c", "echo hello"] });
  await recordTest(session, { argv: ["sh", "-c", "echo '3 passed, 0 failed'"] });
  const pngPath = join(dir, "shot.png");
  await writeFile(pngPath, Buffer.from(PNG_1X1_BASE64, "base64"));
  await recordScreenshot(session, { path: pngPath });
  await recordNote(session, { role: "agent", text: "changed hello" });
  const receipt = await finishReceipt(session, { status: "completed", summary: "done", now });
  return { session, receipt };
}

describe("render", () => {
  test("renders Markdown with task, agent, summary, timeline, artifacts, and hash", async () => {
    const { receipt } = await makeReceipt();
    const markdown = renderReceipt(receipt);
    expect(markdown).toContain(`# Receipt ${receipt.id}`);
    expect(markdown).toContain("render me");
    expect(markdown).toContain("gpt-6-luna");
    expect(markdown).toContain("Commands");
    expect(markdown).toContain("Tests");
    expect(markdown).toContain("Artifacts");
    expect(markdown).toContain("Proof of agent work.");
    expect(markdown).toContain(receipt.hash);
  });

  test("renders a standalone HTML page with an embedded screenshot", async () => {
    const { session, receipt } = await makeReceipt();
    const html = await renderReceiptHtml(receipt, { receiptDir: session.dir, verified: true });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("verified");
    expect(html).toContain("render me");
    expect(html).toContain("gpt-6-luna");
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain(receipt.hash);
  });

  test("shows unverified when verification is false", async () => {
    const { session, receipt } = await makeReceipt();
    const html = await renderReceiptHtml(receipt, { receiptDir: session.dir, verified: false });
    expect(html).toContain("unverified");
  });

  test("renders the proof page with a seal, ledger, and verify command", async () => {
    const { session, receipt } = await makeReceipt();
    const html = await renderReceiptHtml(receipt, { receiptDir: session.dir, verified: true });
    expect(html).toContain("Proof of agent work.");
    expect(html).toContain("VERIFIED");
    expect(html).toContain("data-copy");
    expect(html).toContain(`receipt verify ${receipt.id}/receipt.json`);
    expect(html).toContain("Timeline");
    expect(html).toContain("Artifacts");
  });
});
