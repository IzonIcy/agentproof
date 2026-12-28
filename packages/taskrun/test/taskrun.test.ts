import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyReceipt } from "../../receipt/src/index.ts";
import {
  buildMatrix,
  buildReport,
  buildStandings,
  compareRuns,
  loadRuns,
  loadTask,
  renderComparison,
  renderComparisonHtml,
  renderReport,
  renderReportHtml,
  runTask,
} from "../src/index.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function runGit(args: string[], cwd: string): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
  return stdout;
}

async function makeRepo(): Promise<{ dir: string; base: string }> {
  const dir = await mkdtemp(join(tmpdir(), "taskrun-test-"));
  tempDirs.push(dir);
  await runGit(["init", "-q"], dir);
  await writeFile(join(dir, "hello.txt"), "hello\n");
  await runGit(["add", "hello.txt"], dir);
  await runGit(["commit", "-qm", "init"], dir);
  const base = (await runGit(["rev-parse", "HEAD"], dir)).trim();
  return { dir, base };
}

async function writeTask(dir: string, base: string, name: string, id = "demo"): Promise<string> {
  const path = join(dir, name);
  await writeFile(
    path,
    `id: ${id}
title: demo task
repo: ${dir}
baseCommit: ${base}
prompt: write fixed to hello.txt
pass:
  kind: command
  argv: ["sh", "-c", "grep -q fixed hello.txt"]
  expectedExitCode: 0
timeoutSeconds: 60
`,
  );
  return path;
}

describe("taskrun", () => {
  test("runs a generic agent, grades it, and writes a verifiable receipt", async () => {
    const { dir, base } = await makeRepo();
    const taskPath = await writeTask(dir, base, "task.yaml");
    const resultsDir = join(dir, "results");
    const run = await runTask({
      taskPath,
      harness: "generic",
      model: "test-model",
      agentCmd: "printf 'fixed\\n' > hello.txt",
      resultsDir,
    });

    expect(run.result).toBe("pass");
    expect(run.taskId).toBe("demo");
    expect(run.agent.model).toBe("test-model");
    expect(run.grade.passed).toBe(true);
    expect(run.manifest?.baseCommit).toBe(base);
    expect(run.manifest?.taskHash).toMatch(/^[0-9a-f]{64}$/);
    expect(run.manifest?.harness).toBe(run.agent.harness);
    expect(run.manifest?.harnessVersion).toBeNull();
    expect(run.manifest?.os).toContain(process.platform);
    expect(run.manifest?.node).toBe(process.version);

    const verified = await verifyReceipt(run.receiptPath);
    expect(verified.ok).toBe(true);

    const taskRunJson = JSON.parse(await readFile(join(resultsDir, `${run.id}.json`), "utf8")) as {
      result: string;
      receiptHash: string;
    };
    expect(taskRunJson.result).toBe("pass");
    expect(taskRunJson.receiptHash).toBe(run.receiptHash);

    const report = buildReport([run]);
    expect(report.rows.length).toBe(1);
    expect(report.rows[0]?.passRate).toBe(1);
    expect(report.rows[0]?.receipts.length).toBe(1);

    const markdown = renderReport(report);
    expect(markdown).toContain("demo");
    expect(markdown).toContain("test-model");

    const html = renderReportHtml(report, { baseDir: resultsDir });
    expect(html).toContain("Agentproof leaderboard");
    expect(html).toContain("demo");
    expect(html).toContain("test-model");
    expect(html).toContain("receipt.json");
  });

  test("marks a task as fail when the pass condition fails", async () => {
    const { dir, base } = await makeRepo();
    const taskPath = await writeTask(dir, base, "task.yaml");
    const resultsDir = join(dir, "results-fail");
    const run = await runTask({
      taskPath,
      harness: "generic",
      model: "test-model",
      agentCmd: "true",
      resultsDir,
    });
    expect(run.result).toBe("fail");
    expect(run.grade.passed).toBe(false);
    const verified = await verifyReceipt(run.receiptPath);
    expect(verified.ok).toBe(true);
  });

  test("loads YAML and JSON task files", async () => {
    const { dir, base } = await makeRepo();
    const yamlPath = await writeTask(dir, base, "task.yaml");
    const yamlTask = await loadTask(yamlPath);
    expect(yamlTask.id).toBe("demo");
    expect(yamlTask.pass.kind).toBe("command");

    const jsonPath = join(dir, "task.json");
    await writeFile(
      jsonPath,
      JSON.stringify({
        id: "json-demo",
        title: "json task",
        repo: dir,
        baseCommit: base,
        prompt: "do nothing",
        pass: { kind: "test", argv: ["sh", "-c", "echo 2 passed"], minPassed: 2 },
        timeoutSeconds: 30,
      }),
    );
    const jsonTask = await loadTask(jsonPath);
    expect(jsonTask.id).toBe("json-demo");
    expect(jsonTask.pass.kind).toBe("test");
  });

  test("compares baseline and candidate runs", async () => {
    const { dir, base } = await makeRepo();
    const taskPath = await writeTask(dir, base, "task.yaml");
    const baseline = await runTask({
      taskPath,
      harness: "generic",
      model: "test-model",
      agentCmd: "true",
      resultsDir: join(dir, "baseline"),
    });
    const candidate = await runTask({
      taskPath,
      harness: "generic",
      model: "test-model",
      agentCmd: "printf 'fixed\\n' > hello.txt",
      resultsDir: join(dir, "candidate"),
    });
    const comparison = compareRuns([baseline], [candidate]);
    expect(comparison.rows.length).toBe(1);
    expect(comparison.rows[0]?.baselinePassRate).toBe(0);
    expect(comparison.rows[0]?.candidatePassRate).toBe(1);
    expect(comparison.rows[0]?.passRateDelta).toBe(1);
    const markdown = renderComparison(comparison);
    expect(markdown).toContain("demo");
    expect(markdown).toContain("+100%");
    const html = renderComparisonHtml(comparison);
    expect(html).toContain("Per-task delta");
    expect(html).toContain("demo");
    expect(html).toContain("+100%");
  });

  test("loads runs from a results directory", async () => {
    const { dir, base } = await makeRepo();
    const taskPath = await writeTask(dir, base, "task.yaml");
    const resultsDir = join(dir, "results");
    await runTask({
      taskPath,
      harness: "generic",
      model: "test-model",
      agentCmd: "printf 'fixed\\n' > hello.txt",
      resultsDir,
    });
    const runs = await loadRuns([resultsDir]);
    expect(runs.length).toBe(1);
    expect(runs[0]?.taskId).toBe("demo");
  });

  test("builds standings and a task matrix from runs", async () => {
    const { dir, base } = await makeRepo();
    const taskPath = await writeTask(dir, base, "task.yaml");
    const resultsDir = join(dir, "results-matrix");
    const a = await runTask({
      taskPath,
      harness: "generic",
      model: "model-a",
      agentCmd: "printf 'fixed\\n' > hello.txt",
      resultsDir,
    });
    const b = await runTask({
      taskPath,
      harness: "generic",
      model: "model-b",
      agentCmd: "true",
      resultsDir,
    });
    const report = buildReport([a, b]);
    const standings = buildStandings(report);
    expect(standings.length).toBe(2);
    expect(standings[0]?.model).toBe("model-a");
    expect(standings[0]?.passRate).toBe(1);
    expect(standings[1]?.model).toBe("model-b");
    expect(standings[1]?.passRate).toBe(0);

    const matrix = buildMatrix(report);
    expect(matrix.tasks).toEqual(["demo"]);
    expect(matrix.models.map((entry) => entry.model)).toEqual(["model-a", "model-b"]);
    expect(matrix.cells.get("demo\0model-a")?.passRate).toBe(1);
    expect(matrix.cells.get("demo\0model-b")?.passRate).toBe(0);

    const html = renderReportHtml(report, { baseDir: resultsDir });
    expect(html).toContain("Standings");
    expect(html).toContain("Task matrix");
    expect(html).toContain("model-a");
    expect(html).toContain("model-b");
    expect(html).toContain("Pass all");
  });

  test("computes pass^k across repeated runs", async () => {
    const { dir, base } = await makeRepo();
    const taskOne = await writeTask(dir, base, "task-one.yaml", "task-one");
    const taskTwo = await writeTask(dir, base, "task-two.yaml", "task-two");
    const resultsDir = join(dir, "results-passk");
    const runs = [
      await runTask({
        taskPath: taskOne,
        harness: "generic",
        model: "model-a",
        agentCmd: "printf 'fixed\\n' > hello.txt",
        resultsDir,
      }),
      await runTask({
        taskPath: taskOne,
        harness: "generic",
        model: "model-a",
        agentCmd: "true",
        resultsDir,
      }),
      await runTask({
        taskPath: taskTwo,
        harness: "generic",
        model: "model-a",
        agentCmd: "printf 'fixed\\n' > hello.txt",
        resultsDir,
      }),
      await runTask({
        taskPath: taskTwo,
        harness: "generic",
        model: "model-a",
        agentCmd: "printf 'fixed\\n' > hello.txt",
        resultsDir,
      }),
    ];
    const report = buildReport(runs);
    const standings = buildStandings(report);
    expect(standings.length).toBe(1);
    expect(standings[0]?.passRate).toBe(0.75);
    expect(standings[0]?.passK).toBe(0.5);
    expect(standings[0]?.tasks).toBe(2);
    expect(renderReport(report)).toContain("Pass all");
    expect(renderReportHtml(report, { baseDir: resultsDir })).toContain("50%");
  }, 20000);

  test("renders an empty leaderboard state", () => {
    const report = buildReport([]);
    const html = renderReportHtml(report);
    expect(html).toContain("No runs yet");
    expect(html).toContain("taskrun run");
    const markdown = renderReport(report);
    expect(markdown).toContain("No runs yet");
  });
});
