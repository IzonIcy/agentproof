import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ArtifactRef, Receipt, ReceiptEvent, ReceiptSummary } from "./types.ts";

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h${minutes}m`;
  if (minutes > 0) return `${minutes}m${seconds}s`;
  return `${seconds}s`;
}

export function formatCost(costUsd: number | null): string {
  return costUsd === null ? "n/a" : `$${costUsd.toFixed(2)}`;
}

export function formatTokens(summary: ReceiptSummary): string {
  if (summary.tokens === null) return "n/a";
  const parts = [`${summary.tokens.input} in`, `${summary.tokens.output} out`];
  if (summary.tokens.cacheRead > 0) parts.push(`${summary.tokens.cacheRead} cache read`);
  if (summary.tokens.cacheWrite > 0) parts.push(`${summary.tokens.cacheWrite} cache write`);
  if (summary.tokens.reasoning > 0) parts.push(`${summary.tokens.reasoning} reasoning`);
  return parts.join(" / ");
}

export function formatTests(tests: ReceiptSummary["tests"]): string {
  return `${tests.passed} passed, ${tests.failed} failed, ${tests.skipped} skipped`;
}

export function formatDiff(diff: ReceiptSummary["diff"]): string {
  const files = diff.filesChanged === 1 ? "file" : "files";
  return `${diff.filesChanged} ${files}, +${diff.insertions} -${diff.deletions}`;
}

function mdEscape(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function isoDate(value: string): string {
  return value.length >= 10 ? value.slice(0, 10) : value;
}

function isoTime(value: string): string {
  return value.length >= 19 ? value.slice(11, 19) : value;
}

function eventSummary(event: ReceiptEvent): string {
  switch (event.kind) {
    case "session_start":
      return `started in \`${event.cwd}\``;
    case "prompt":
      return `prompt: ${mdEscape(truncate(event.text, 160))}`;
    case "command":
      return `\`$ ${mdEscape(event.argv.join(" "))}\` -> exit ${event.exitCode} (${formatDuration(event.durationMs)})`;
    case "test":
      return `\`$ ${mdEscape(event.argv.join(" "))}\` -> ${event.passed} passed, ${event.failed} failed, ${event.skipped} skipped (${formatDuration(event.durationMs)})`;
    case "diff":
      return `${event.filesChanged} ${event.filesChanged === 1 ? "file" : "files"}, +${event.insertions} -${event.deletions}`;
    case "screenshot":
      return `${event.media} ${event.width}x${event.height} \`${event.file.path}\``;
    case "note":
      return `${event.role}: ${mdEscape(truncate(event.text, 200))}`;
    case "token_usage":
      return `${event.input} in / ${event.output} out, ${event.costUsd === null ? "cost n/a" : `$${event.costUsd.toFixed(2)}`}`;
    case "wait":
      return `waiting: ${mdEscape(event.reason)}`;
    case "resume":
      return "resumed";
    case "session_end":
      return `${event.status}: ${mdEscape(truncate(event.summary, 200))}`;
  }
}

export function renderReceipt(receipt: Receipt): string {
  const lines: string[] = [];
  lines.push(`# Receipt ${receipt.id}`);
  lines.push("");
  lines.push(`**Proof of agent work.** Issued ${isoDate(receipt.createdAt)}.`);
  lines.push("");
  lines.push(
    `**Status:** ${receipt.summary.status} · **Duration:** ${formatDuration(receipt.summary.durationMs)} · **Cost:** ${formatCost(receipt.summary.costUsd)}`,
  );
  lines.push("");
  lines.push("## Task");
  lines.push("");
  lines.push(receipt.task.prompt);
  lines.push("");
  lines.push(`- Repo: \`${receipt.task.repo}\``);
  lines.push(`- Base commit: \`${receipt.task.baseCommit || "unknown"}\``);
  lines.push("");
  lines.push("## Agent");
  lines.push("");
  lines.push(`- Harness: \`${receipt.agent.harness}\``);
  lines.push(`- Model: \`${receipt.agent.model}\``);
  if (receipt.agent.reasoningEffort !== undefined) {
    lines.push(`- Reasoning effort: \`${receipt.agent.reasoningEffort}\``);
  }
  if (receipt.agent.sessionId !== undefined) {
    lines.push(`- Session: \`${receipt.agent.sessionId}\``);
  }
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(`| Commands | ${receipt.summary.commands} |`);
  lines.push(`| Tests | ${formatTests(receipt.summary.tests)} |`);
  lines.push(`| Diff | ${formatDiff(receipt.summary.diff)} |`);
  lines.push(`| Tokens | ${formatTokens(receipt.summary)} |`);
  lines.push(`| Cost | ${formatCost(receipt.summary.costUsd)} |`);
  lines.push(`| Screenshots | ${receipt.summary.screenshots} |`);
  lines.push("");
  lines.push("## Timeline");
  lines.push("");
  lines.push("| Time | Event | Detail |");
  lines.push("| --- | --- | --- |");
  for (const event of receipt.events) {
    lines.push(`| ${event.at} | ${event.kind} | ${eventSummary(event)} |`);
  }
  lines.push("");
  lines.push("## Artifacts");
  lines.push("");
  for (const artifact of receipt.artifacts) {
    lines.push(
      `- \`${artifact.path}\` (${artifact.bytes} bytes, ${artifact.mediaType}) sha256 \`${artifact.sha256}\``,
    );
  }
  lines.push("");
  const notes = receipt.events.filter((event) => event.kind === "note");
  if (notes.length > 0) {
    lines.push("## Notes");
    lines.push("");
    for (const note of notes) {
      if (note.kind === "note") {
        lines.push(`- **${note.role}:** ${note.text.replace(/\r?\n/g, " ")}`);
      }
    }
    lines.push("");
  }
  lines.push("## Verify");
  lines.push("");
  lines.push("```sh");
  lines.push(`receipt verify ${receipt.id}/receipt.json`);
  lines.push("```");
  lines.push("");
  lines.push(`Hash: \`${receipt.hash}\``);
  lines.push("");
  return lines.join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function readArtifactText(receiptDir: string, ref: ArtifactRef): Promise<string> {
  if (ref.bytes > 200_000) {
    return `[artifact too large to embed: ${ref.bytes} bytes]`;
  }
  return readFile(join(receiptDir, ref.path), "utf8");
}

async function readArtifactDataUri(receiptDir: string, ref: ArtifactRef): Promise<string | null> {
  if (!ref.mediaType.startsWith("image/")) return null;
  const bytes = await readFile(join(receiptDir, ref.path));
  return `data:${ref.mediaType};base64,${Buffer.from(bytes).toString("base64")}`;
}

function detailsHtml(summary: string, content: string): string {
  return `<details class="artifact-details"><summary>${escapeHtml(summary)}</summary><pre>${escapeHtml(content)}</pre></details>`;
}

function kindLabel(kind: ReceiptEvent["kind"]): string {
  switch (kind) {
    case "session_start":
      return "start";
    case "session_end":
      return "end";
    case "token_usage":
      return "tokens";
    case "screenshot":
      return "shot";
    default:
      return kind;
  }
}

function statusClass(status: Receipt["summary"]["status"]): string {
  if (status === "completed") return "green";
  if (status === "failed") return "red";
  return "amber";
}

function statusPill(status: Receipt["summary"]["status"]): string {
  return `<span class="pill ${statusClass(status)}">${escapeHtml(status)}</span>`;
}

function verifiedPill(verified: boolean | undefined): string {
  if (verified === true) return `<span class="pill green">verified</span>`;
  if (verified === false) return `<span class="pill red">unverified</span>`;
  return `<span class="pill muted">not checked</span>`;
}

function sealHtml(verified: boolean | undefined): string {
  const label = verified === true ? "verified" : verified === false ? "unverified" : "not checked";
  const mark = verified === true ? "✓" : verified === false ? "✕" : "?";
  const text = verified === true ? "VERIFIED" : verified === false ? "UNVERIFIED" : "UNCHECKED";
  const cls = verified === true ? "green" : verified === false ? "red" : "muted";
  return `<div class="seal ${cls}" role="img" aria-label="${label}">
  <div>
    <div class="seal-mark">${mark}</div>
    <div class="seal-text">${text}</div>
    <div class="seal-sub">AGENTPROOF</div>
  </div>
</div>`;
}

async function eventDetailHtml(event: ReceiptEvent, receiptDir: string | undefined): Promise<string> {
  switch (event.kind) {
    case "session_start":
      return `<span class="muted">started in</span> <code>${escapeHtml(event.cwd)}</code>`;
    case "prompt":
      return `<blockquote class="prompt-quote">${escapeHtml(event.text)}</blockquote>`;
    case "command": {
      const exitClass = event.exitCode === 0 ? "ok" : "bad";
      const parts = [
        `<code class="cmd">$ ${escapeHtml(event.argv.join(" "))}</code>`,
        `<span class="exit ${exitClass}">exit ${event.exitCode}</span>`,
        `<span class="muted">${formatDuration(event.durationMs)}</span>`,
      ];
      if (receiptDir !== undefined) {
        const stdout = await readArtifactText(receiptDir, event.stdout);
        const stderr = await readArtifactText(receiptDir, event.stderr);
        if (stdout.length > 0) parts.push(detailsHtml("stdout", stdout));
        if (stderr.length > 0) parts.push(detailsHtml("stderr", stderr));
      }
      return `<div class="detail-stack">${parts.join(" ")}</div>`;
    }
    case "test": {
      const passClass = event.failed > 0 ? "bad" : "ok";
      const counts = [
        `${event.passed} passed`,
        event.failed > 0 ? `${event.failed} failed` : "",
        event.skipped > 0 ? `${event.skipped} skipped` : "",
      ]
        .filter((part) => part.length > 0)
        .join(", ");
      const parts = [
        `<code class="cmd">$ ${escapeHtml(event.argv.join(" "))}</code>`,
        `<span class="exit ${passClass}">${counts}</span>`,
        `<span class="muted">${formatDuration(event.durationMs)}</span>`,
      ];
      if (receiptDir !== undefined) {
        const output = await readArtifactText(receiptDir, event.output);
        if (output.length > 0) parts.push(detailsHtml("output", output));
      }
      return `<div class="detail-stack">${parts.join(" ")}</div>`;
    }
    case "diff": {
      const parts = [
        `<span class="diffstat"><span class="pos">+${event.insertions}</span> <span class="neg">−${event.deletions}</span></span>`,
        `<span class="muted">${event.filesChanged} ${event.filesChanged === 1 ? "file" : "files"}</span>`,
      ];
      if (receiptDir !== undefined) {
        const patch = await readArtifactText(receiptDir, event.patch);
        if (patch.length > 0) parts.push(detailsHtml("patch", patch));
      }
      return `<div class="detail-stack">${parts.join(" ")}</div>`;
    }
    case "screenshot": {
      if (receiptDir !== undefined && event.media === "image") {
        const uri = await readArtifactDataUri(receiptDir, event.file);
        if (uri !== null) {
          return `<figure class="shot"><img src="${uri}" alt="${escapeHtml(event.file.path)}" /><figcaption>${escapeHtml(event.file.path)} · ${event.width}×${event.height}</figcaption></figure>`;
        }
      }
      return `<code>${escapeHtml(event.file.path)}</code> <span class="muted">${event.media} ${event.width}×${event.height}</span>`;
    }
    case "note":
      return `<div class="note"><span class="note-role">${escapeHtml(event.role)}</span> ${escapeHtml(event.text)}</div>`;
    case "token_usage":
      return `<span class="muted">${formatCount(event.input)} in / ${formatCount(event.output)} out · ${event.costUsd === null ? "cost n/a" : `$${event.costUsd.toFixed(2)}`}</span>`;
    case "wait":
      return `<span class="muted">waiting: ${escapeHtml(event.reason)}</span>`;
    case "resume":
      return `<span class="muted">resumed</span>`;
    case "session_end":
      return `<div class="detail-stack"><span class="pill ${statusClass(event.status)}">${escapeHtml(event.status)}</span> <span>${escapeHtml(event.summary)}</span></div>`;
  }
}

export async function renderReceiptHtml(
  receipt: Receipt,
  options: { receiptDir?: string; verified?: boolean } = {},
): Promise<string> {
  const receiptDir = options.receiptDir;
  const verified = options.verified;
  const testsTotal = receipt.summary.tests.passed + receipt.summary.tests.failed;
  const tokensTotal =
    receipt.summary.tokens === null ? null : receipt.summary.tokens.input + receipt.summary.tokens.output;

  const timelineRows: string[] = [];
  for (const event of receipt.events) {
    timelineRows.push(
      `<tr><td class="time" title="${escapeHtml(event.at)}">${escapeHtml(isoTime(event.at))}</td><td class="kind"><span class="kind-pill ${escapeHtml(event.kind)}">${escapeHtml(kindLabel(event.kind))}</span></td><td class="detail">${await eventDetailHtml(event, receiptDir)}</td></tr>`,
    );
  }

  const artifactRows = receipt.artifacts
    .map(
      (artifact) => `<div class="artifact">
  <div class="path">${escapeHtml(artifact.path)}</div>
  <div class="meta">${artifact.bytes} bytes · ${escapeHtml(artifact.mediaType)}</div>
  <div class="hash">${escapeHtml(artifact.sha256)}</div>
</div>`,
    )
    .join("\n");

  const verifyCommand = `receipt verify ${receipt.id}/receipt.json`;
  const agentParts = [
    `<span class="key">harness</span> ${escapeHtml(receipt.agent.harness)}`,
    `<span class="key">model</span> ${escapeHtml(receipt.agent.model)}`,
  ];
  if (receipt.agent.reasoningEffort !== undefined) {
    agentParts.push(`<span class="key">effort</span> ${escapeHtml(receipt.agent.reasoningEffort)}`);
  }
  if (receipt.agent.sessionId !== undefined) {
    agentParts.push(`<span class="key">session</span> ${escapeHtml(receipt.agent.sessionId)}`);
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<title>Receipt ${escapeHtml(receipt.id)}</title>
<style>
:root {
  color-scheme: light dark;
  --desk: #e9e4d8;
  --paper: #fbf8f1;
  --paper-2: #f4efe4;
  --ink: #1c1b18;
  --muted: #6f6a5e;
  --faint: #9b9587;
  --rule: #d9d2c3;
  --rule-strong: #c4bca9;
  --green: #1f7a4d;
  --green-soft: #e3f1e8;
  --red: #b3261e;
  --red-soft: #f7e4e1;
  --amber: #9a5b00;
  --amber-soft: #f7ecd8;
  --blue: #1f5f99;
  --blue-soft: #e4eef7;
  --violet: #6b3fa0;
  --violet-soft: #efe7f7;
  --terminal: #1b1c18;
  --terminal-ink: #f4f1e8;
  --terminal-green: #7ee2a8;
  --shadow: 0 1px 2px rgba(28, 27, 24, 0.06), 0 24px 60px -24px rgba(28, 27, 24, 0.28);
  --serif: ui-serif, "New York", "Iowan Old Style", "Palatino Linotype", Georgia, serif;
  --sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
  --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --desk: #0b0c0a;
    --paper: #141511;
    --paper-2: #1a1b16;
    --ink: #ece9df;
    --muted: #a09b8e;
    --faint: #6f6b60;
    --rule: #2b2c25;
    --rule-strong: #3a3b32;
    --green: #5fd39a;
    --green-soft: #163326;
    --red: #ff8a80;
    --red-soft: #3a1c1a;
    --amber: #f0b35a;
    --amber-soft: #33270f;
    --blue: #8ab8e8;
    --blue-soft: #15283a;
    --violet: #c3a0f0;
    --violet-soft: #2a1e3a;
    --terminal: #0a0b09;
    --terminal-ink: #ece9df;
    --terminal-green: #7ee2a8;
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 24px 60px -24px rgba(0, 0, 0, 0.7);
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--desk);
  color: var(--ink);
  font-family: var(--sans);
  line-height: 1.5;
  background-image: radial-gradient(rgba(28, 27, 24, 0.035) 1px, transparent 1px);
  background-size: 4px 4px;
}
@media (prefers-color-scheme: dark) {
  body { background-image: radial-gradient(rgba(255, 255, 255, 0.025) 1px, transparent 1px); }
}
.sheet {
  position: relative;
  max-width: 1080px;
  margin: 32px auto;
  padding: 40px 44px 32px;
  background: var(--paper);
  border: 1px solid var(--rule);
  border-radius: 4px;
  box-shadow: var(--shadow);
}
.sheet::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 6px;
  background: repeating-linear-gradient(90deg, var(--rule) 0 6px, transparent 6px 12px);
  opacity: 0.7;
}
.masthead { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
.brand { font-family: var(--mono); font-size: 10px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--muted); }
.brand strong { color: var(--ink); font-weight: 700; }
.title { font-family: var(--serif); font-size: clamp(56px, 9vw, 88px); line-height: 0.92; letter-spacing: -0.045em; margin: 18px 0 10px; font-weight: 600; }
.serial { font-family: var(--mono); font-size: 12px; color: var(--muted); word-break: break-all; }
.tagline { font-family: var(--serif); font-size: 18px; font-style: italic; color: var(--muted); margin-top: 6px; }
.status-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-family: var(--mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.pill.green { color: var(--green); background: var(--green-soft); border-color: color-mix(in srgb, var(--green) 25%, transparent); }
.pill.red { color: var(--red); background: var(--red-soft); border-color: color-mix(in srgb, var(--red) 25%, transparent); }
.pill.amber { color: var(--amber); background: var(--amber-soft); border-color: color-mix(in srgb, var(--amber) 25%, transparent); }
.pill.muted { color: var(--muted); background: var(--paper-2); border-color: var(--rule); }
.seal {
  flex: none;
  width: 118px;
  height: 118px;
  border-radius: 50%;
  border: 2px solid var(--green);
  box-shadow: inset 0 0 0 4px var(--paper), inset 0 0 0 5px var(--green);
  display: grid;
  place-items: center;
  text-align: center;
  color: var(--green);
  transform: rotate(-7deg);
  font-family: var(--mono);
}
.seal.red { color: var(--red); border-color: var(--red); box-shadow: inset 0 0 0 4px var(--paper), inset 0 0 0 5px var(--red); }
.seal.muted { color: var(--muted); border-color: var(--muted); box-shadow: inset 0 0 0 4px var(--paper), inset 0 0 0 5px var(--muted); }
.seal-mark { font-size: 26px; line-height: 1; font-weight: 700; }
.seal-text { font-size: 10px; letter-spacing: 0.14em; font-weight: 700; margin-top: 4px; }
.seal-sub { font-size: 8px; letter-spacing: 0.12em; opacity: 0.8; margin-top: 2px; }
.ledger {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  margin-top: 28px;
  border-top: 1px solid var(--rule-strong);
  border-bottom: 1px solid var(--rule-strong);
}
.ledger .cell { padding: 14px 16px 14px 0; border-right: 1px dashed var(--rule); }
.ledger .cell:last-child { border-right: none; }
.ledger .label { font-family: var(--mono); font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
.ledger .value { font-family: var(--serif); font-size: 30px; line-height: 1.1; letter-spacing: -0.03em; margin-top: 6px; font-weight: 600; }
.ledger .value small { font-family: var(--mono); font-size: 10px; letter-spacing: 0; color: var(--muted); font-weight: 400; margin-left: 4px; }
.pos { color: var(--green); }
.neg { color: var(--red); }
.columns { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: 40px; margin-top: 32px; align-items: start; }
.side { position: sticky; top: 24px; display: flex; flex-direction: column; gap: 28px; }
.main { min-width: 0; }
.eyebrow { font-family: var(--mono); font-size: 9px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--muted); margin-bottom: 8px; }
.task-prompt { font-family: var(--serif); font-size: 20px; line-height: 1.35; letter-spacing: -0.01em; margin: 0 0 12px; white-space: pre-wrap; }
.meta { font-family: var(--mono); font-size: 11px; color: var(--muted); line-height: 1.7; }
.meta code { color: var(--ink); }
.agent-line { font-family: var(--mono); font-size: 11px; line-height: 1.8; }
.agent-line .key { color: var(--muted); }
.terminal {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 11px 12px;
  border-radius: 8px;
  background: var(--terminal);
  color: var(--terminal-ink);
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.5;
}
.terminal .prompt { color: var(--terminal-green); }
.terminal .command { flex: 1; min-width: 0; word-break: break-all; }
.copy {
  flex: none;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  font-family: var(--mono);
  font-size: 9px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  padding: 4px 7px;
  cursor: pointer;
}
.copy:hover { background: rgba(255, 255, 255, 0.14); }
.hash-row { display: flex; align-items: flex-start; gap: 8px; margin-top: 10px; }
.hash-row .hash { flex: 1; min-width: 0; font-family: var(--mono); font-size: 10px; line-height: 1.6; color: var(--faint); word-break: break-all; }
.hash-row .copy { color: var(--muted); border-color: var(--rule); background: transparent; }
.hash-row .copy:hover { background: var(--paper-2); }
.timeline { width: 100%; border-collapse: collapse; }
.timeline th { font-family: var(--mono); font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); text-align: left; padding: 0 10px 8px 0; border-bottom: 1px solid var(--rule-strong); }
.timeline td { padding: 12px 10px 12px 0; border-bottom: 1px dashed var(--rule); vertical-align: top; font-size: 13px; }
.timeline td.time { width: 78px; white-space: nowrap; font-family: var(--mono); font-size: 10px; color: var(--faint); }
.timeline td.kind { width: 96px; }
.timeline td.detail { min-width: 0; }
.timeline td.detail code { overflow-wrap: anywhere; }
.kind-pill {
  display: inline-block;
  padding: 3px 7px;
  border-radius: 4px;
  font-family: var(--mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
  background: var(--paper-2);
}
.kind-pill.command { color: var(--blue); background: var(--blue-soft); }
.kind-pill.test { color: var(--green); background: var(--green-soft); }
.kind-pill.diff { color: var(--violet); background: var(--violet-soft); }
.kind-pill.note { color: var(--amber); background: var(--amber-soft); }
.kind-pill.screenshot { color: var(--blue); background: var(--blue-soft); }
.detail-stack { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.cmd { font-family: var(--mono); font-size: 11px; word-break: break-word; }
.exit { display: inline-block; padding: 2px 6px; border-radius: 4px; font-family: var(--mono); font-size: 9px; font-weight: 700; letter-spacing: 0.04em; }
.exit.ok { color: var(--green); background: var(--green-soft); }
.exit.bad { color: var(--red); background: var(--red-soft); }
.diffstat { font-family: var(--mono); font-size: 11px; font-weight: 700; }
.muted { color: var(--muted); }
.prompt-quote { margin: 0; padding: 8px 12px; border-left: 2px solid var(--rule-strong); font-family: var(--serif); font-size: 15px; line-height: 1.45; white-space: pre-wrap; }
.note { font-size: 13px; }
.note-role { font-family: var(--mono); font-size: 9px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--amber); margin-right: 4px; }
.artifact-details { margin-top: 6px; }
.artifact-details summary { cursor: pointer; font-family: var(--mono); font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
.artifact-details summary:hover { color: var(--ink); }
pre { margin: 8px 0 0; padding: 10px 12px; border: 1px solid var(--rule); border-radius: 6px; background: var(--paper-2); font-family: var(--mono); font-size: 11px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; overflow-x: auto; }
.shot { margin: 8px 0 0; }
.shot img { display: block; max-width: 100%; border: 1px solid var(--rule); border-radius: 6px; }
.shot figcaption { margin-top: 6px; font-family: var(--mono); font-size: 10px; color: var(--muted); }
.artifacts { margin-top: 32px; }
.verify { margin-top: 32px; }
.artifact { display: flex; flex-direction: column; gap: 4px; padding: 12px 0; border-bottom: 1px dashed var(--rule); }
.artifact .path { font-family: var(--mono); font-size: 11px; overflow-wrap: anywhere; }
.artifact .meta { font-family: var(--mono); font-size: 10px; color: var(--muted); }
.artifact .hash { font-family: var(--mono); font-size: 10px; color: var(--faint); overflow-wrap: anywhere; }
.footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--rule-strong); font-family: var(--mono); font-size: 10px; color: var(--muted); }
@media (max-width: 820px) {
  .sheet { margin: 0; border-radius: 0; border-left: none; border-right: none; padding: 28px 20px; }
  .masthead { flex-direction: column; }
  .seal { width: 92px; height: 92px; }
  .ledger { grid-template-columns: repeat(3, 1fr); }
  .ledger .cell:nth-child(3) { border-right: none; }
  .ledger .cell:nth-child(n + 4) { border-top: 1px dashed var(--rule); }
  .columns { grid-template-columns: 1fr; gap: 28px; }
  .side { position: static; }
  .timeline td.time { width: 64px; }
  .timeline td.kind { width: 92px; }
}
@media print {
  body { background: #fff; background-image: none; }
  .sheet { margin: 0; max-width: none; border: none; border-radius: 0; box-shadow: none; padding: 0; }
  .sheet::before { display: none; }
  .copy { display: none; }
  .side { position: static; }
}
</style>
</head>
<body>
<main class="sheet">
  <header class="masthead">
    <div>
      <div class="brand"><strong>Agentproof</strong> / Receipt</div>
      <h1 class="title">Receipt</h1>
      <div class="serial">${escapeHtml(receipt.id)}</div>
      <div class="tagline">Proof of agent work.</div>
      <div class="status-row">
        ${statusPill(receipt.summary.status)}
        ${verifiedPill(verified)}
      </div>
    </div>
    ${sealHtml(verified)}
  </header>

  <section class="ledger" aria-label="Summary">
    <div class="cell"><div class="label">Duration</div><div class="value">${formatDuration(receipt.summary.durationMs)}</div></div>
    <div class="cell"><div class="label">Commands</div><div class="value">${receipt.summary.commands}</div></div>
    <div class="cell"><div class="label">Tests</div><div class="value">${receipt.summary.tests.passed} / ${testsTotal}<small>passed</small></div></div>
    <div class="cell"><div class="label">Diff</div><div class="value"><span class="pos">+${receipt.summary.diff.insertions}</span> <span class="neg">−${receipt.summary.diff.deletions}</span><small>${receipt.summary.diff.filesChanged} ${receipt.summary.diff.filesChanged === 1 ? "file" : "files"}</small></div></div>
    <div class="cell"><div class="label">Tokens</div><div class="value">${tokensTotal === null ? "n/a" : formatCount(tokensTotal)}<small>in + out</small></div></div>
    <div class="cell"><div class="label">Cost</div><div class="value">${formatCost(receipt.summary.costUsd)}</div></div>
  </section>

  <div class="columns">
    <aside class="side">
      <section>
        <div class="eyebrow">Task</div>
        <p class="task-prompt">${escapeHtml(receipt.task.prompt)}</p>
        <div class="meta">repo <code>${escapeHtml(receipt.task.repo)}</code><br />base <code>${escapeHtml(receipt.task.baseCommit || "unknown")}</code></div>
      </section>
      <section>
        <div class="eyebrow">Agent</div>
        <div class="agent-line">${agentParts.join("<br />")}</div>
      </section>
    </aside>

    <div class="main">
      <section>
        <div class="eyebrow">Timeline</div>
        <table class="timeline">
          <thead><tr><th>Time</th><th>Event</th><th>Detail</th></tr></thead>
          <tbody>
${timelineRows.join("\n")}
          </tbody>
        </table>
      </section>

      <section class="artifacts">
        <div class="eyebrow">Artifacts</div>
        ${artifactRows}
      </section>

      <section class="verify">
        <div class="eyebrow">Verify</div>
        <div class="terminal">
          <span class="command"><span class="prompt">$</span> ${escapeHtml(verifyCommand)}</span>
          <button class="copy" type="button" data-copy="${escapeHtml(verifyCommand)}">Copy</button>
        </div>
        <div class="hash-row">
          <code class="hash">${escapeHtml(receipt.hash)}</code>
          <button class="copy" type="button" data-copy="${escapeHtml(receipt.hash)}">Copy</button>
        </div>
      </section>
    </div>
  </div>

  <footer class="footer">
    <span>Agentproof · issued ${escapeHtml(isoDate(receipt.createdAt))}</span>
    <span>${escapeHtml(verifyCommand)}</span>
  </footer>
</main>
<script>
(function () {
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return false; });
    }
    return Promise.resolve(false);
  }
  function fallbackCopy(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (error) { ok = false; }
    area.remove();
    return ok;
  }
  document.querySelectorAll("[data-copy]").forEach(function (button) {
    button.addEventListener("click", function () {
      var text = button.getAttribute("data-copy") || "";
      var original = button.textContent;
      copyText(text).then(function (ok) {
        if (!ok) ok = fallbackCopy(text);
        button.textContent = ok ? "Copied" : "Copy failed";
        setTimeout(function () { button.textContent = original; }, 1200);
      });
    });
  });
})();
</script>
</body>
</html>
`;
}
