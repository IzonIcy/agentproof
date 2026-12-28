import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { formatDuration, isRecord } from "../../receipt/src/index.ts";
import type { Report, ReportRow, TaskRun } from "./types.ts";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1];
  const b = sorted[mid];
  if (a === undefined || b === undefined) return null;
  return (a + b) / 2;
}

function compareNullable(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

export function buildReport(runs: TaskRun[]): Report {
  const groups = new Map<string, TaskRun[]>();
  for (const run of runs) {
    const key = `${run.taskId}\0${run.agent.model}\0${run.agent.harness}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [run]);
    } else {
      group.push(run);
    }
  }

  const rows: ReportRow[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (first === undefined) continue;
    const passCount = group.filter((run) => run.result === "pass").length;
    const durations = group.map((run) => run.durationMs);
    const tokens = group
      .map((run) => run.tokens)
      .filter((value): value is NonNullable<TaskRun["tokens"]> => value !== null)
      .map((value) => value.input + value.output);
    const costs = group
      .map((run) => run.costUsd)
      .filter((value): value is number => value !== null);
    rows.push({
      taskId: first.taskId,
      model: first.agent.model,
      harness: first.agent.harness,
      runs: group.length,
      passRate: passCount / group.length,
      medianDurationMs: median(durations) ?? 0,
      medianTokens: median(tokens),
      medianCostUsd: median(costs),
      receipts: group.map((run) => run.receiptPath),
    });
  }
  rows.sort(
    (a, b) =>
      a.taskId.localeCompare(b.taskId) ||
      a.model.localeCompare(b.model) ||
      a.harness.localeCompare(b.harness),
  );
  return { generatedAt: new Date().toISOString(), runs, rows };
}

export type Standing = {
  rank: number;
  model: string;
  harness: string;
  tasks: number;
  runs: number;
  passRate: number;
  passK: number;
  medianDurationMs: number;
  medianTokens: number | null;
  medianCostUsd: number | null;
  receipts: string[];
};

export function buildStandings(report: Report): Standing[] {
  const groups = new Map<string, TaskRun[]>();
  for (const run of report.runs) {
    const key = `${run.agent.model}\0${run.agent.harness}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [run]);
    } else {
      group.push(run);
    }
  }

  const standings: Standing[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (first === undefined) continue;
    const passCount = group.filter((run) => run.result === "pass").length;
    const durations = group.map((run) => run.durationMs);
    const tokens = group
      .map((run) => run.tokens)
      .filter((value): value is NonNullable<TaskRun["tokens"]> => value !== null)
      .map((value) => value.input + value.output);
    const costs = group
      .map((run) => run.costUsd)
      .filter((value): value is number => value !== null);
    const byTask = new Map<string, TaskRun[]>();
    for (const run of group) {
      const taskRuns = byTask.get(run.taskId) ?? [];
      taskRuns.push(run);
      byTask.set(run.taskId, taskRuns);
    }
    const taskGroups = [...byTask.values()];
    const passK =
      taskGroups.length === 0
        ? 0
        : taskGroups.filter((taskRuns) => taskRuns.every((run) => run.result === "pass")).length /
          taskGroups.length;
    standings.push({
      rank: 0,
      model: first.agent.model,
      harness: first.agent.harness,
      tasks: byTask.size,
      runs: group.length,
      passRate: passCount / group.length,
      passK,
      medianDurationMs: median(durations) ?? 0,
      medianTokens: median(tokens),
      medianCostUsd: median(costs),
      receipts: group.map((run) => run.receiptPath),
    });
  }

  standings.sort(
    (a, b) =>
      b.passRate - a.passRate ||
      a.medianDurationMs - b.medianDurationMs ||
      compareNullable(a.medianCostUsd, b.medianCostUsd) ||
      a.model.localeCompare(b.model) ||
      a.harness.localeCompare(b.harness),
  );
  standings.forEach((standing, index) => {
    standing.rank = index + 1;
  });
  return standings;
}

export type MatrixModel = {
  model: string;
  harnesses: string[];
};

export type MatrixCell = {
  passRate: number | null;
  runs: number;
};

export type Matrix = {
  tasks: string[];
  models: MatrixModel[];
  cells: Map<string, MatrixCell>;
};

export function buildMatrix(report: Report): Matrix {
  const tasks = [...new Set(report.runs.map((run) => run.taskId))].sort();
  const modelMap = new Map<string, Set<string>>();
  for (const run of report.runs) {
    const harnesses = modelMap.get(run.agent.model) ?? new Set<string>();
    harnesses.add(run.agent.harness);
    modelMap.set(run.agent.model, harnesses);
  }
  const models: MatrixModel[] = [...modelMap.entries()]
    .map(([model, harnesses]) => ({ model, harnesses: [...harnesses].sort() }))
    .sort((a, b) => a.model.localeCompare(b.model));

  const cells = new Map<string, MatrixCell>();
  for (const task of tasks) {
    for (const { model } of models) {
      const runs = report.runs.filter((run) => run.taskId === task && run.agent.model === model);
      if (runs.length === 0) {
        cells.set(`${task}\0${model}`, { passRate: null, runs: 0 });
        continue;
      }
      const passCount = runs.filter((run) => run.result === "pass").length;
      cells.set(`${task}\0${model}`, { passRate: passCount / runs.length, runs: runs.length });
    }
  }
  return { tasks, models, cells };
}

function formatCost(costUsd: number | null): string {
  return costUsd === null ? "n/a" : `$${costUsd.toFixed(2)}`;
}

function formatTokens(tokens: number | null): string {
  return tokens === null ? "n/a" : Math.round(tokens).toLocaleString("en-US");
}

function formatPassRate(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function totalCost(runs: TaskRun[]): number | null {
  const costs = runs.map((run) => run.costUsd).filter((value): value is number => value !== null);
  if (costs.length === 0) return null;
  return costs.reduce((sum, value) => sum + value, 0);
}

function manifestSummary(report: Report): string[] {
  const harnesses = new Map<string, string>();
  const systems = new Set<string>();
  for (const run of report.runs) {
    const manifest = run.manifest;
    if (manifest === undefined) continue;
    const version = manifest.harnessVersion ?? "unknown";
    harnesses.set(`${manifest.harness} ${version}`, `${manifest.harness} ${version}`);
    systems.add(manifest.os);
  }
  return [...harnesses.values()].sort().concat([...systems].sort());
}

export function renderReport(report: Report): string {
  const standings = buildStandings(report);
  const matrix = buildMatrix(report);
  const lines: string[] = [];
  lines.push("# Agentproof leaderboard");
  lines.push("");
  lines.push(`Generated ${report.generatedAt}`);
  lines.push("");
  lines.push(
    `**${report.runs.length} ${report.runs.length === 1 ? "run" : "runs"} · ${matrix.tasks.length} ${matrix.tasks.length === 1 ? "task" : "tasks"} · ${matrix.models.length} ${matrix.models.length === 1 ? "model" : "models"} · ${standings.length} ${standings.length === 1 ? "configuration" : "configurations"}**`,
  );
  lines.push("");
  const manifestMeta = manifestSummary(report);
  if (manifestMeta.length > 0) {
    lines.push(`Manifests: ${manifestMeta.join(" · ")}`);
    lines.push("");
  }

  if (report.runs.length === 0) {
    lines.push("No runs yet. Run a task to start the leaderboard.");
    lines.push("");
    lines.push("```sh");
    lines.push("taskrun run --task tasks/lumiterm-add-feature.yaml --harness codex --model gpt-6-luna --repeat 3");
    lines.push("```");
    lines.push("");
    return lines.join("\n");
  }

  lines.push("## Standings");
  lines.push("");
  lines.push("| # | Model | Harness | Tasks | Runs | Pass rate | Pass all | Median time | Median tokens | Median cost |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const standing of standings) {
    lines.push(
      `| ${standing.rank} | ${standing.model} | ${standing.harness} | ${standing.tasks} | ${standing.runs} | ${formatPassRate(standing.passRate)} | ${formatPassRate(standing.passK)} | ${formatDuration(standing.medianDurationMs)} | ${formatTokens(standing.medianTokens)} | ${formatCost(standing.medianCostUsd)} |`,
    );
  }
  lines.push("");

  lines.push("## Task matrix");
  lines.push("");
  lines.push(`| Task | ${matrix.models.map((entry) => entry.model).join(" | ")} |`);
  lines.push(`| --- | ${matrix.models.map(() => "---").join(" | ")} |`);
  for (const task of matrix.tasks) {
    const cells = matrix.models.map((entry) => {
      const cell = matrix.cells.get(`${task}\0${entry.model}`);
      if (cell === undefined || cell.passRate === null) return "—";
      return `${formatPassRate(cell.passRate)} (${cell.runs})`;
    });
    lines.push(`| ${task} | ${cells.join(" | ")} |`);
  }
  lines.push("");

  lines.push("## Runs");
  lines.push("");
  lines.push("| Task | Model | Harness | Runs | Pass rate | Median time | Median tokens | Median cost | Receipts |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const row of report.rows) {
    const receipts = row.receipts.map((path, index) => `[${index + 1}](${path})`).join(" ");
    lines.push(
      `| ${row.taskId} | ${row.model} | ${row.harness} | ${row.runs} | ${formatPassRate(row.passRate)} | ${formatDuration(row.medianDurationMs)} | ${formatTokens(row.medianTokens)} | ${formatCost(row.medianCostUsd)} | ${receipts} |`,
    );
  }
  lines.push("");
  lines.push("Every row links to a receipt. Verify one with `receipt verify <path>`.");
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

function rateClass(rate: number): string {
  if (rate >= 1) return "rate-100";
  if (rate <= 0) return "rate-0";
  return "rate-partial";
}

function cellClass(rate: number | null): string {
  if (rate === null) return "cell-none";
  if (rate >= 1) return "cell-100";
  if (rate <= 0) return "cell-0";
  return "cell-partial";
}

function receiptLinks(paths: string[], baseDir: string): string {
  return paths
    .map((path, index) => {
      const href = relative(baseDir, resolve(path));
      return `<a href="${escapeHtml(href)}">${index + 1}</a>`;
    })
    .join(" ");
}

export function renderReportHtml(report: Report, options: { baseDir?: string } = {}): string {
  const baseDir = options.baseDir ?? process.cwd();
  const standings = buildStandings(report);
  const matrix = buildMatrix(report);
  const runs = report.runs.length;
  const passCount = report.runs.filter((run) => run.result === "pass").length;
  const overallPassRate = runs === 0 ? 0 : passCount / runs;
  const cost = totalCost(report.runs);
  const harnessCount = new Set(report.runs.map((run) => run.agent.harness)).size;
  const manifestMeta = manifestSummary(report);

  const standingsRows = standings
    .map((standing) => {
      const pct = Math.round(standing.passRate * 100);
      const passKPct = Math.round(standing.passK * 100);
      return `<tr>
<td class="rank ${standing.rank === 1 ? "rank-1" : ""}">${standing.rank}</td>
<td class="model">${escapeHtml(standing.model)}</td>
<td><span class="harness">${escapeHtml(standing.harness)}</span></td>
<td>${standing.tasks}</td>
<td>${standing.runs}</td>
<td><div class="rate ${rateClass(standing.passRate)}"><div class="bar"><span style="width:${pct}%"></span></div><span class="pct">${pct}%</span></div></td>
<td class="passk" title="Tasks where every run passed">${passKPct}%</td>
<td>${formatDuration(standing.medianDurationMs)}</td>
<td>${formatTokens(standing.medianTokens)}</td>
<td>${formatCost(standing.medianCostUsd)}</td>
<td class="receipts">${receiptLinks(standing.receipts, baseDir)}</td>
</tr>`;
    })
    .join("\n");

  const matrixHeader = matrix.models
    .map(
      (entry) =>
        `<th><span class="matrix-model">${escapeHtml(entry.model)}</span><span class="matrix-harness">${escapeHtml(entry.harnesses.join(" · "))}</span></th>`,
    )
    .join("");
  const matrixRows = matrix.tasks
    .map((task) => {
      const cells = matrix.models
        .map((entry) => {
          const cell = matrix.cells.get(`${task}\0${entry.model}`);
          if (cell === undefined || cell.passRate === null) {
            return `<td><div class="cell cell-none"><span class="cell-pct">—</span><span class="cell-runs">no runs</span></div></td>`;
          }
          const pct = Math.round(cell.passRate * 100);
          return `<td><div class="cell ${cellClass(cell.passRate)}"><span class="cell-pct">${pct}%</span><span class="cell-runs">${cell.runs} ${cell.runs === 1 ? "run" : "runs"}</span></div></td>`;
        })
        .join("");
      return `<tr><td class="matrix-task">${escapeHtml(task)}</td>${cells}</tr>`;
    })
    .join("\n");

  const runRows = report.rows
    .map(
      (row) => `<tr>
<td class="task-cell">${escapeHtml(row.taskId)}</td>
<td class="model">${escapeHtml(row.model)}</td>
<td><span class="harness">${escapeHtml(row.harness)}</span></td>
<td>${row.runs}</td>
<td>${formatPassRate(row.passRate)}</td>
<td>${formatDuration(row.medianDurationMs)}</td>
<td>${formatTokens(row.medianTokens)}</td>
<td>${formatCost(row.medianCostUsd)}</td>
<td class="receipts">${receiptLinks(row.receipts, baseDir)}</td>
</tr>`,
    )
    .join("\n");

  const body =
    runs === 0
      ? `<section class="empty">
  <div class="empty-mark" aria-hidden="true"><span></span><span></span><span></span></div>
  <h2>No runs yet</h2>
  <p>Run a task to start the leaderboard. Every run writes a verifiable receipt.</p>
  <div class="code-card">
    <div class="code-label">Run a task</div>
    <pre><code>taskrun run --task tasks/lumiterm-add-feature.yaml --harness codex --model gpt-6-luna --repeat 3</code></pre>
  </div>
</section>`
      : `<section class="summary" aria-label="Summary">
  <div class="stat"><div class="stat-label">Runs</div><div class="stat-value">${runs}</div></div>
  <div class="stat"><div class="stat-label">Tasks</div><div class="stat-value">${matrix.tasks.length}</div></div>
  <div class="stat"><div class="stat-label">Models</div><div class="stat-value">${matrix.models.length}</div></div>
  <div class="stat"><div class="stat-label">Harnesses</div><div class="stat-value">${harnessCount}</div></div>
  <div class="stat"><div class="stat-label">Pass rate</div><div class="stat-value">${formatPassRate(overallPassRate)}</div></div>
  <div class="stat"><div class="stat-label">Total cost</div><div class="stat-value">${formatCost(cost)}</div></div>
</section>

<section class="block">
  <div class="block-head"><h2>Standings</h2><span class="block-note">Ranked by pass rate, then median time</span></div>
  <div class="table-scroll">
    <table class="standings">
      <thead><tr><th>#</th><th>Model</th><th>Harness</th><th>Tasks</th><th>Runs</th><th>Pass rate</th><th>Pass all</th><th>Median time</th><th>Median tokens</th><th>Median cost</th><th>Receipts</th></tr></thead>
      <tbody>
${standingsRows}
      </tbody>
    </table>
  </div>
</section>

<section class="block">
  <div class="block-head"><h2>Task matrix</h2><span class="block-note">Pass rate by task and model</span></div>
  <div class="table-scroll">
    <table class="matrix">
      <thead><tr><th>Task</th>${matrixHeader}</tr></thead>
      <tbody>
${matrixRows}
      </tbody>
    </table>
  </div>
</section>

<section class="block">
  <div class="block-head"><h2>Runs</h2><span class="block-note">Every row links to a receipt</span></div>
  <div class="table-scroll">
    <table class="runs">
      <thead><tr><th>Task</th><th>Model</th><th>Harness</th><th>Runs</th><th>Pass rate</th><th>Median time</th><th>Median tokens</th><th>Median cost</th><th>Receipts</th></tr></thead>
      <tbody>
${runRows}
      </tbody>
    </table>
  </div>
</section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark light" />
<title>Agentproof leaderboard</title>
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
  --accent-bar: #5b8def;
  --green: #4ade80;
  --green-soft: #10261a;
  --amber: #fbbf24;
  --amber-soft: #2a210c;
  --red: #f87171;
  --red-soft: #2a1212;
  --shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 24px 60px -24px rgba(0, 0, 0, 0.7);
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
    --accent-bar: #3b6fd4;
    --green: #15803d;
    --green-soft: #dcfce7;
    --amber: #b45309;
    --amber-soft: #fef3c7;
    --red: #b91c1c;
    --red-soft: #fee2e2;
    --shadow: 0 1px 2px rgba(20, 22, 26, 0.06), 0 24px 60px -24px rgba(20, 22, 26, 0.22);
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
.page { max-width: 1120px; margin: 0 auto; padding: 40px 24px 64px; }
.masthead { padding-bottom: 28px; border-bottom: 1px solid var(--rule-strong); }
.brand { font-family: var(--mono); font-size: 10px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--muted); }
.brand strong { color: var(--text); font-weight: 700; }
.title { font-family: var(--display); font-size: clamp(64px, 11vw, 112px); line-height: 0.86; letter-spacing: -0.06em; font-weight: 800; margin: 20px 0 12px; }
.subhead { display: flex; flex-wrap: wrap; align-items: baseline; gap: 12px; }
.leaderboard-label { font-family: var(--mono); font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: var(--accent); }
.tagline { font-size: 15px; color: var(--muted); }
.meta-row { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 18px; font-family: var(--mono); font-size: 10px; letter-spacing: 0.04em; color: var(--faint); }
.summary { display: grid; grid-template-columns: repeat(6, 1fr); margin-top: 28px; border-top: 1px solid var(--rule-strong); border-bottom: 1px solid var(--rule-strong); }
.stat { padding: 16px 18px 16px 0; border-right: 1px dashed var(--rule); }
.stat:last-child { border-right: none; }
.stat-label { font-family: var(--mono); font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
.stat-value { font-family: var(--mono); font-size: 30px; font-weight: 700; letter-spacing: -0.04em; margin-top: 6px; }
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
.rank { font-family: var(--mono); font-weight: 700; color: var(--muted); }
.rank-1 { color: var(--accent); }
.model { font-weight: 600; }
.harness { display: inline-block; padding: 2px 7px; border-radius: 4px; background: var(--panel-2); border: 1px solid var(--rule); font-family: var(--mono); font-size: 10px; color: var(--muted); }
.rate { display: flex; align-items: center; gap: 8px; min-width: 130px; }
.bar { flex: 1; height: 6px; border-radius: 999px; background: var(--rule); overflow: hidden; }
.bar span { display: block; height: 100%; border-radius: 999px; background: var(--accent-bar); }
.rate-partial .bar span { background: var(--amber); }
.rate-0 .bar span { background: var(--red); }
.pct { font-family: var(--mono); font-size: 11px; font-weight: 700; min-width: 38px; text-align: right; }
.passk { font-family: var(--mono); font-size: 11px; font-weight: 700; color: var(--muted); }
.receipts a { display: inline-block; min-width: 20px; padding: 2px 6px; border-radius: 4px; background: var(--panel-2); border: 1px solid var(--rule); color: var(--text); font-family: var(--mono); font-size: 10px; text-decoration: none; text-align: center; }
.receipts a:hover { border-color: var(--accent); color: var(--accent); }
.matrix th { vertical-align: bottom; }
.matrix-model { display: block; font-family: var(--sans); font-size: 12px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--text); }
.matrix-harness { display: block; margin-top: 2px; font-family: var(--mono); font-size: 9px; letter-spacing: 0.04em; color: var(--faint); }
.matrix-task { font-family: var(--mono); font-size: 11px; color: var(--muted); }
.matrix td { padding: 8px; }
.cell { min-width: 110px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--rule); background: var(--panel-2); }
.cell-100 { background: var(--green-soft); border-color: color-mix(in srgb, var(--green) 30%, transparent); }
.cell-partial { background: var(--amber-soft); border-color: color-mix(in srgb, var(--amber) 30%, transparent); }
.cell-0 { background: var(--red-soft); border-color: color-mix(in srgb, var(--red) 30%, transparent); }
.cell-none { opacity: 0.55; }
.cell-pct { display: block; font-family: var(--mono); font-size: 16px; font-weight: 700; letter-spacing: -0.02em; }
.cell-runs { display: block; margin-top: 2px; font-family: var(--mono); font-size: 9px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.task-cell { font-family: var(--mono); font-size: 11px; }
.empty { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 64px 24px 48px; }
.empty-mark { display: flex; align-items: flex-end; gap: 5px; height: 44px; margin-bottom: 18px; }
.empty-mark span { display: block; width: 8px; border-radius: 3px; background: var(--accent); }
.empty-mark span:nth-child(1) { height: 18px; opacity: 0.45; }
.empty-mark span:nth-child(2) { height: 34px; }
.empty-mark span:nth-child(3) { height: 26px; opacity: 0.7; }
.empty h2 { font-size: 28px; }
.empty p { max-width: 420px; margin: 8px 0 20px; color: var(--muted); }
.code-card { width: 100%; max-width: 720px; text-align: left; border: 1px solid var(--rule); border-radius: 10px; background: var(--panel); overflow: hidden; }
.code-label { padding: 9px 14px; border-bottom: 1px solid var(--rule); font-family: var(--mono); font-size: 9px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
.code-card pre { margin: 0; padding: 14px; overflow-x: auto; font-family: var(--mono); font-size: 11px; line-height: 1.6; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
.callout { margin-top: 40px; padding: 20px; border: 1px solid var(--rule); border-radius: 12px; background: var(--panel); }
.callout-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 14px; }
.callout h2 { font-size: 18px; }
.callout-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.callout .code-card { max-width: none; background: var(--panel-2); }
.footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; margin-top: 40px; padding-top: 18px; border-top: 1px solid var(--rule-strong); font-family: var(--mono); font-size: 10px; color: var(--muted); }
.footer code { color: var(--text); }
@media (max-width: 820px) {
  .page { padding: 28px 16px 48px; }
  .summary { grid-template-columns: repeat(3, 1fr); }
  .stat:nth-child(3) { border-right: none; }
  .stat:nth-child(n + 4) { border-top: 1px dashed var(--rule); }
  .callout-grid { grid-template-columns: 1fr; }
}
@media print {
  body { background: #fff; background-image: none; }
  .page { max-width: none; padding: 0; }
  .table-scroll { border: none; }
  .callout { break-inside: avoid; }
}
</style>
</head>
<body>
<main class="page">
  <header class="masthead">
    <div class="brand"><strong>Agentproof</strong> / Taskrun</div>
    <h1 class="title">TASKRUN</h1>
    <div class="subhead">
      <span class="leaderboard-label">Leaderboard</span>
      <span class="tagline">Reproducible benchmarks for coding agents.</span>
    </div>
    <div class="meta-row">
      <span>Generated ${escapeHtml(report.generatedAt)}</span>
      <span>${runs} ${runs === 1 ? "run" : "runs"}</span>
      <span>${matrix.tasks.length} ${matrix.tasks.length === 1 ? "task" : "tasks"}</span>
      <span>${matrix.models.length} ${matrix.models.length === 1 ? "model" : "models"}</span>
      ${manifestMeta.map((entry) => `<span>${escapeHtml(entry)}</span>`).join("\n      ")}
    </div>
  </header>

  ${body}

  <section class="callout">
    <div class="callout-head">
      <h2>Run your own</h2>
      <span class="block-note">Every run writes a receipt you can verify</span>
    </div>
    <div class="callout-grid">
      <div class="code-card">
        <div class="code-label">Run a task</div>
        <pre><code>taskrun run --task tasks/lumiterm-add-feature.yaml --harness codex --model gpt-6-luna --repeat 3</code></pre>
      </div>
      <div class="code-card">
        <div class="code-label">Build the leaderboard</div>
        <pre><code>taskrun report results --format html --out results/leaderboard.html</code></pre>
      </div>
    </div>
  </section>

  <footer class="footer">
    <span>Every row links to a receipt. Verify one with <code>receipt verify &lt;path&gt;</code>.</span>
    <span>Agentproof · Taskrun</span>
  </footer>
</main>
</body>
</html>
`;
}

function isTaskRun(value: unknown): value is TaskRun {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.taskId === "string" &&
    typeof value.result === "string" &&
    typeof value.receiptPath === "string" &&
    typeof value.receiptHash === "string" &&
    isRecord(value.agent) &&
    isRecord(value.grade)
  );
}

async function readTaskRun(path: string): Promise<TaskRun> {
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!isTaskRun(raw)) {
    throw new Error(`Not a TaskRun JSON file: ${path}`);
  }
  return raw;
}

export async function loadRuns(paths: string[]): Promise<TaskRun[]> {
  const runs: TaskRun[] = [];
  for (const path of paths) {
    const abs = resolve(path);
    const info = await stat(abs);
    if (info.isDirectory()) {
      const entries = await readdir(abs);
      for (const entry of entries.filter((name) => name.endsWith(".json")).sort()) {
        runs.push(await readTaskRun(join(abs, entry)));
      }
    } else {
      runs.push(await readTaskRun(abs));
    }
  }
  return runs;
}
