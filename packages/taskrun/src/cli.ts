#!/usr/bin/env bun
import { dirname, resolve } from "node:path";
import { ui } from "../../receipt/src/index.ts";
import { compareRuns, renderComparison, renderComparisonHtml } from "./compare.ts";
import { buildReport, buildStandings, loadRuns, renderReport, renderReportHtml } from "./report.ts";
import { runTask } from "./runner.ts";
import type { TaskRun } from "./types.ts";

const VERSION = "0.1.0";

type Flags = Map<string, string | true>;

type Parsed = {
  flags: Flags;
  positionals: string[];
};

function parseArgs(argv: string[]): Parsed {
  const flags: Flags = new Map();
  const positionals: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags.set(arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        const next = argv[index + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags.set(arg.slice(2), next);
          index += 1;
        } else {
          flags.set(arg.slice(2), true);
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { flags, positionals };
}

function flagString(flags: Flags, name: string): string | undefined {
  const value = flags.get(name);
  if (value === undefined) return undefined;
  if (value === true) throw new Error(`--${name} requires a value`);
  return value;
}

function flagBool(flags: Flags, name: string): boolean {
  return flags.get(name) === true;
}

function flagNumber(flags: Flags, name: string): number | undefined {
  const value = flagString(flags, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a number`);
  return parsed;
}

function usage(): string {
  return `taskrun: reproducible benchmarks for coding agents

Usage:
  taskrun run --task <file> --harness <name> --model <id> [--repeat N] [--keep]
              [--agent-cmd <cmd>] [--provider <name>] [--results <dir>] [--timeout <seconds>]
  taskrun report [paths...] [--format markdown|json|html] [--out <file>]
  taskrun compare <baselineDir> <candidateDir> [--format markdown|json|html] [--out <file>]
  taskrun --version

Harnesses: generic, codex, opencode, t3
`;
}

async function writeOutput(content: string, out: string | undefined): Promise<void> {
  if (out !== undefined) {
    await Bun.write(out, content);
    process.stderr.write(`${ui.dim("wrote")} ${out}\n`);
  } else {
    process.stdout.write(content);
  }
}

async function cmdRun(parsed: Parsed): Promise<void> {
  const taskPath = flagString(parsed.flags, "task");
  const model = flagString(parsed.flags, "model");
  if (taskPath === undefined) throw new Error("taskrun run needs --task <file>");
  if (model === undefined) throw new Error("taskrun run needs --model <id>");
  const harness = flagString(parsed.flags, "harness") ?? "generic";
  const repeat = flagNumber(parsed.flags, "repeat") ?? 1;
  if (!Number.isInteger(repeat) || repeat < 1) {
    throw new Error("--repeat must be a positive integer");
  }
  const agentCmd = flagString(parsed.flags, "agent-cmd");
  const provider = flagString(parsed.flags, "provider");
  const resultsDir = flagString(parsed.flags, "results") ?? "results";
  const timeoutSeconds = flagNumber(parsed.flags, "timeout");
  const keep = flagBool(parsed.flags, "keep");

  const runs: TaskRun[] = [];
  for (let index = 0; index < repeat; index += 1) {
    const run = await runTask({
      taskPath,
      harness,
      model,
      agentCmd,
      provider,
      resultsDir,
      keep,
      timeoutSeconds,
    });
    runs.push(run);
    const label =
      run.result === "pass"
        ? ui.green("PASS")
        : run.result === "timeout"
          ? ui.yellow("TIMEOUT")
          : ui.red(run.result.toUpperCase());
    process.stdout.write(`${label} ${run.taskId} ${ui.dim(run.agent.model)} ${ui.dim(run.receiptPath)}\n`);
  }
  const passed = runs.filter((run) => run.result === "pass").length;
  const failed = runs.length - passed;
  process.stdout.write(
    `${ui.dim("summary")} ${runs.length} ${runs.length === 1 ? "run" : "runs"} · ${ui.green(`${passed} passed`)}${failed > 0 ? ` · ${ui.red(`${failed} failed`)}` : ""}\n`,
  );
  if (runs.some((run) => run.result !== "pass")) {
    process.exitCode = 1;
  }
}

async function cmdReport(parsed: Parsed): Promise<void> {
  const paths = parsed.positionals.length > 0 ? parsed.positionals : ["results"];
  const format = flagString(parsed.flags, "format") ?? "markdown";
  if (format !== "markdown" && format !== "json" && format !== "html") {
    throw new Error("--format must be markdown, json, or html");
  }
  const out = flagString(parsed.flags, "out");
  const runs = await loadRuns(paths);
  const report = buildReport(runs);
  let content: string;
  if (format === "json") {
    content = `${JSON.stringify({ ...report, standings: buildStandings(report) }, null, 2)}\n`;
  } else if (format === "html") {
    content = renderReportHtml(report, {
      baseDir: out !== undefined ? dirname(resolve(out)) : process.cwd(),
    });
  } else {
    content = renderReport(report);
  }
  await writeOutput(content, out);
}

async function cmdCompare(parsed: Parsed): Promise<void> {
  const baselinePath = parsed.positionals[0];
  const candidatePath = parsed.positionals[1];
  if (baselinePath === undefined || candidatePath === undefined) {
    throw new Error("taskrun compare needs <baselineDir> <candidateDir>");
  }
  const format = flagString(parsed.flags, "format") ?? "markdown";
  if (format !== "markdown" && format !== "json" && format !== "html") {
    throw new Error("--format must be markdown, json, or html");
  }
  const out = flagString(parsed.flags, "out");
  const baseline = await loadRuns([baselinePath]);
  const candidate = await loadRuns([candidatePath]);
  const comparison = compareRuns(baseline, candidate);
  const content =
    format === "json"
      ? `${JSON.stringify(comparison, null, 2)}\n`
      : format === "html"
        ? renderComparisonHtml(comparison)
        : renderComparison(comparison);
  await writeOutput(content, out);
}

async function main(): Promise<void> {
  const [command, ...args] = Bun.argv.slice(2);
  if (command === "--version" || command === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (command === undefined || command === "help" || command === "--help" || command === "-h") {
    process.stdout.write(usage());
    return;
  }
  const parsed = parseArgs(args);
  switch (command) {
    case "run":
      await cmdRun(parsed);
      break;
    case "report":
      await cmdReport(parsed);
      break;
    case "compare":
      await cmdCompare(parsed);
      break;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
