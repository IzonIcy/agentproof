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
