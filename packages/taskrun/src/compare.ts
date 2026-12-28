import { formatDuration } from "../../receipt/src/index.ts";
import { buildReport } from "./report.ts";
import type { Comparison, ComparisonRow, TaskRun } from "./types.ts";

function keyOf(row: { taskId: string; model: string; harness: string }): string {
  return `${row.taskId}\0${row.model}\0${row.harness}`;
}

export function compareRuns(baseline: TaskRun[], candidate: TaskRun[]): Comparison {
  const baselineReport = buildReport(baseline);
  const candidateReport = buildReport(candidate);
  const baselineByKey = new Map(baselineReport.rows.map((row) => [keyOf(row), row]));
  const candidateByKey = new Map(candidateReport.rows.map((row) => [keyOf(row), row]));
  const keys = new Set([...baselineByKey.keys(), ...candidateByKey.keys()]);
  const rows: ComparisonRow[] = [];

  for (const key of keys) {
    const baselineRow = baselineByKey.get(key);
    const candidateRow = candidateByKey.get(key);
    const first = baselineRow ?? candidateRow;
    if (first === undefined) continue;
    const baselinePassRate = baselineRow?.passRate ?? 0;
    const candidatePassRate = candidateRow?.passRate ?? 0;
    const baselineDuration = baselineRow?.medianDurationMs ?? 0;
    const candidateDuration = candidateRow?.medianDurationMs ?? 0;
    const baselineTokens = baselineRow?.medianTokens ?? null;
    const candidateTokens = candidateRow?.medianTokens ?? null;
    const baselineCost = baselineRow?.medianCostUsd ?? null;
    const candidateCost = candidateRow?.medianCostUsd ?? null;
    rows.push({
      taskId: first.taskId,
      model: first.model,
      harness: first.harness,
      baselineRuns: baselineRow?.runs ?? 0,
      candidateRuns: candidateRow?.runs ?? 0,
      baselinePassRate,
      candidatePassRate,
      passRateDelta: candidatePassRate - baselinePassRate,
      baselineMedianDurationMs: baselineDuration,
      candidateMedianDurationMs: candidateDuration,
      durationDeltaMs: candidateDuration - baselineDuration,
      baselineMedianTokens: baselineTokens,
      candidateMedianTokens: candidateTokens,
      tokensDelta:
        baselineTokens !== null && candidateTokens !== null ? candidateTokens - baselineTokens : null,
      baselineMedianCostUsd: baselineCost,
      candidateMedianCostUsd: candidateCost,
      costDeltaUsd: baselineCost !== null && candidateCost !== null ? candidateCost - baselineCost : null,
    });
  }

  rows.sort(
    (a, b) =>
      a.taskId.localeCompare(b.taskId) ||
      a.model.localeCompare(b.model) ||
      a.harness.localeCompare(b.harness),
  );
  return { generatedAt: new Date().toISOString(), rows };
}

function formatPassRate(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function formatPassDelta(delta: number): string {
  const sign = delta >= 0 ? "+" : "";
  return `${sign}${Math.round(delta * 100)}%`;
}

function formatDurationDelta(deltaMs: number): string {
  if (deltaMs === 0) return "0s";
  const sign = deltaMs > 0 ? "+" : "-";
  return `${sign}${formatDuration(Math.abs(deltaMs))}`;
}

function formatTokens(tokens: number | null): string {
  return tokens === null ? "n/a" : Math.round(tokens).toString();
}

function formatTokensDelta(delta: number | null): string {
  if (delta === null) return "n/a";
  const sign = delta >= 0 ? "+" : "";
  return `${sign}${Math.round(delta)}`;
}

function formatCost(costUsd: number | null): string {
  return costUsd === null ? "n/a" : `$${costUsd.toFixed(2)}`;
}

function formatCostDelta(delta: number | null): string {
  if (delta === null) return "n/a";
  const sign = delta >= 0 ? "+" : "-";
  return `${sign}$${Math.abs(delta).toFixed(2)}`;
}

export function renderComparison(comparison: Comparison): string {
  const improved = comparison.rows.filter((row) => row.passRateDelta > 0).length;
  const regressed = comparison.rows.filter((row) => row.passRateDelta < 0).length;
  const unchanged = comparison.rows.length - improved - regressed;
  const lines: string[] = [];
  lines.push("# Agentproof comparison");
  lines.push("");
  lines.push(`Generated ${comparison.generatedAt}`);
  lines.push("");
  lines.push(`**${improved} improved · ${regressed} regressed · ${unchanged} unchanged**`);
  lines.push("");
  lines.push("| Task | Model | Harness | Pass rate | Time | Tokens | Cost |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const row of comparison.rows) {
    lines.push(
      `| ${row.taskId} | ${row.model} | ${row.harness} | ${formatPassRate(row.baselinePassRate)} → ${formatPassRate(row.candidatePassRate)} (${formatPassDelta(row.passRateDelta)}) | ${formatDuration(row.baselineMedianDurationMs)} → ${formatDuration(row.candidateMedianDurationMs)} (${formatDurationDelta(row.durationDeltaMs)}) | ${formatTokens(row.baselineMedianTokens)} → ${formatTokens(row.candidateMedianTokens)} (${formatTokensDelta(row.tokensDelta)}) | ${formatCost(row.baselineMedianCostUsd)} → ${formatCost(row.candidateMedianCostUsd)} (${formatCostDelta(row.costDeltaUsd)}) |`,
    );
  }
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

function deltaClass(goodDelta: number | null): string {
  if (goodDelta === null || goodDelta === 0) return "delta-flat";
  return goodDelta > 0 ? "delta-up" : "delta-down";
}

export function renderComparisonHtml(comparison: Comparison): string {
  const improved = comparison.rows.filter((row) => row.passRateDelta > 0).length;
  const regressed = comparison.rows.filter((row) => row.passRateDelta < 0).length;
  const unchanged = comparison.rows.length - improved - regressed;
  const rows = comparison.rows
    .map(
      (row) => `<tr>
<td class="task-cell">${escapeHtml(row.taskId)}</td>
<td class="model">${escapeHtml(row.model)}</td>
<td><span class="harness">${escapeHtml(row.harness)}</span></td>
<td>${formatPassRate(row.baselinePassRate)} → ${formatPassRate(row.candidatePassRate)}</td>
<td class="${deltaClass(row.passRateDelta)}">${formatPassDelta(row.passRateDelta)}</td>
<td>${formatDuration(row.baselineMedianDurationMs)} → ${formatDuration(row.candidateMedianDurationMs)}</td>
<td class="${deltaClass(-row.durationDeltaMs)}">${formatDurationDelta(row.durationDeltaMs)}</td>
<td>${formatTokens(row.baselineMedianTokens)} → ${formatTokens(row.candidateMedianTokens)}</td>
<td class="${deltaClass(row.tokensDelta === null ? null : -row.tokensDelta)}">${formatTokensDelta(row.tokensDelta)}</td>
<td>${formatCost(row.baselineMedianCostUsd)} → ${formatCost(row.candidateMedianCostUsd)}</td>
<td class="${deltaClass(row.costDeltaUsd === null ? null : -row.costDeltaUsd)}">${formatCostDelta(row.costDeltaUsd)}</td>
</tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark light" />
<title>Agentproof comparison</title>
<style>
:root {
  color-scheme: dark light;
  --bg: #08090b;
  --panel: #101216;
  --panel-2: #15181d;
  --text: #f2f4f7;
  --muted: #8b93a1;
  --faint: #5b6270;
  --rule: #1e222a;
  --rule-strong: #2a2f39;
  --accent: #7aa7ff;
  --green: #4ade80;
  --red: #f87171;
  --display: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  --sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
  --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #f6f5f0;
    --panel: #ffffff;
    --panel-2: #f1f0ea;
    --text: #14161a;
    --muted: #5f6672;
    --faint: #8b919c;
    --rule: #e2e0d8;
    --rule-strong: #cfccc2;
    --accent: #1f4fa3;
    --green: #15803d;
    --red: #b91c1c;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: var(--sans);
  line-height: 1.5;
  background-image: radial-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px);
  background-size: 4px 4px;
}
@media (prefers-color-scheme: light) {
  body { background-image: radial-gradient(rgba(20, 22, 26, 0.035) 1px, transparent 1px); }
}
.page { max-width: 1180px; margin: 0 auto; padding: 40px 24px 64px; }
.masthead { padding-bottom: 28px; border-bottom: 1px solid var(--rule-strong); }
.brand { font-family: var(--mono); font-size: 10px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--muted); }
.brand strong { color: var(--text); font-weight: 700; }
.title { font-family: var(--display); font-size: clamp(56px, 10vw, 96px); line-height: 0.86; letter-spacing: -0.06em; font-weight: 800; margin: 20px 0 12px; }
.subhead { display: flex; flex-wrap: wrap; align-items: baseline; gap: 12px; }
.compare-label { font-family: var(--mono); font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: var(--accent); }
.tagline { font-size: 15px; color: var(--muted); }
.meta-row { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 18px; font-family: var(--mono); font-size: 10px; letter-spacing: 0.04em; color: var(--faint); }
.summary { display: grid; grid-template-columns: repeat(4, 1fr); margin-top: 28px; border-top: 1px solid var(--rule-strong); border-bottom: 1px solid var(--rule-strong); }
.stat { padding: 16px 18px 16px 0; border-right: 1px dashed var(--rule); }
.stat:last-child { border-right: none; }
.stat-label { font-family: var(--mono); font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
.stat-value { font-family: var(--mono); font-size: 30px; font-weight: 700; letter-spacing: -0.04em; margin-top: 6px; }
.stat-up .stat-value { color: var(--green); }
.stat-down .stat-value { color: var(--red); }
.block { margin-top: 36px; }
.block-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
h2 { font-family: var(--display); font-size: 22px; letter-spacing: -0.03em; margin: 0; font-weight: 700; }
.block-note { font-family: var(--mono); font-size: 10px; letter-spacing: 0.04em; color: var(--faint); }
.table-scroll { overflow-x: auto; border: 1px solid var(--rule); border-radius: 10px; background: var(--panel); }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th { font-family: var(--mono); font-size: 9px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); text-align: left; padding: 11px 14px; border-bottom: 1px solid var(--rule-strong); white-space: nowrap; }
td { padding: 12px 14px; border-bottom: 1px solid var(--rule); vertical-align: middle; white-space: nowrap; }
tbody tr:last-child td { border-bottom: none; }
tbody tr:hover td { background: color-mix(in srgb, var(--text) 3%, transparent); }
.model { font-weight: 600; }
.harness { display: inline-block; padding: 2px 7px; border-radius: 4px; background: var(--panel-2); border: 1px solid var(--rule); font-family: var(--mono); font-size: 10px; color: var(--muted); }
.task-cell { font-family: var(--mono); font-size: 11px; }
.delta-up { color: var(--green); font-family: var(--mono); font-weight: 700; }
.delta-down { color: var(--red); font-family: var(--mono); font-weight: 700; }
.delta-flat { color: var(--muted); font-family: var(--mono); font-weight: 700; }
.footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; margin-top: 40px; padding-top: 18px; border-top: 1px solid var(--rule-strong); font-family: var(--mono); font-size: 10px; color: var(--muted); }
@media (max-width: 820px) {
  .page { padding: 28px 16px 48px; }
  .summary { grid-template-columns: repeat(2, 1fr); }
  .stat:nth-child(2) { border-right: none; }
  .stat:nth-child(n + 3) { border-top: 1px dashed var(--rule); }
}
</style>
</head>
<body>
<main class="page">
  <header class="masthead">
    <div class="brand"><strong>Agentproof</strong> / Taskrun</div>
    <h1 class="title">COMPARE</h1>
    <div class="subhead">
      <span class="compare-label">Per-task delta</span>
      <span class="tagline">Baseline → candidate, task by task.</span>
    </div>
    <div class="meta-row">
      <span>Generated ${escapeHtml(comparison.generatedAt)}</span>
      <span>${comparison.rows.length} ${comparison.rows.length === 1 ? "row" : "rows"}</span>
    </div>
  </header>

  <section class="summary" aria-label="Summary">
    <div class="stat stat-up"><div class="stat-label">Improved</div><div class="stat-value">${improved}</div></div>
    <div class="stat stat-down"><div class="stat-label">Regressed</div><div class="stat-value">${regressed}</div></div>
    <div class="stat"><div class="stat-label">Unchanged</div><div class="stat-value">${unchanged}</div></div>
    <div class="stat"><div class="stat-label">Rows</div><div class="stat-value">${comparison.rows.length}</div></div>
  </section>

  <section class="block">
    <div class="block-head"><h2>Per-task delta</h2><span class="block-note">Green is better, red is worse</span></div>
    <div class="table-scroll">
      <table>
        <thead><tr><th>Task</th><th>Model</th><th>Harness</th><th>Pass rate</th><th>Δ pass</th><th>Time</th><th>Δ time</th><th>Tokens</th><th>Δ tokens</th><th>Cost</th><th>Δ cost</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
    </div>
  </section>

  <footer class="footer">
    <span>Baseline → candidate. Every row is a per-task delta.</span>
    <span>Agentproof · Taskrun</span>
  </footer>
</main>
</body>
</html>
`;
}
