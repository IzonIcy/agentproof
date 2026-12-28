#!/usr/bin/env bun
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { renderBadge } from "./badge.ts";
import { importT3Thread } from "./adapters/t3.ts";
import { resolveCommit } from "./adapters/git.ts";
import { runProcess } from "./adapters/process.ts";
import {
  finishReceipt,
  initReceipt,
  recordCommand,
  recordDiff,
  recordNote,
  recordScreenshot,
  recordTest,
  recordTokenUsage,
  resume,
  waitForUser,
} from "./recorder.ts";
import { renderReceipt, renderReceiptHtml } from "./render.ts";
import { replayReceipt } from "./replay.ts";
import { ReceiptSession } from "./store.ts";
import type { AgentInfo, Receipt, ReceiptStatus, SessionFile, TestEvent } from "./types.ts";
import { ui } from "./ui.ts";
import { verifyReceipt } from "./verify.ts";

const VERSION = "0.1.0";

type Flags = Map<string, string | true>;

type Parsed = {
  flags: Flags;
  positionals: string[];
  rest: string[];
};

function parseArgs(argv: string[]): Parsed {
  const flags: Flags = new Map();
  const positionals: string[] = [];
  let rest: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg === "--") {
      rest = argv.slice(index + 1);
      break;
    }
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
  return { flags, positionals, rest };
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
  return `receipt: proof for agent work

Usage:
  receipt init --task <text|file> [--repo <path>] [--base <ref>] [--harness <name>] [--model <id>]
               [--reasoning <effort>] [--session-id <id>] [--title <title>] [--receipt-root <dir>]
  receipt wrap --task <text|file> [--repo <path>] [--base <ref>] [--harness <name>] [--model <id>]
               [--reasoning <effort>] [--session-id <id>] [--title <title>] [--receipt-root <dir>]
               [--test <command>] [--timeout <seconds>] [--summary <text>] [--quiet] -- <command...>
  receipt run -- <command...> [--timeout <seconds>] [--quiet]
  receipt test -- <command...> [--passed N] [--failed N] [--skipped N] [--timeout <seconds>]
  receipt diff [--base <ref>]
  receipt shot <path> [--media image|video]
  receipt shot --out <path> [--media image|video] -- <command...>
  receipt note --role agent|user --message <text>
  receipt token --input N --output N [--cache-read N] [--cache-write N] [--reasoning N] [--cost <usd>]
  receipt wait --reason <text>
  receipt resume
  receipt finish [--status completed|failed|aborted] [--summary <text>]
  receipt verify <receipt.json|dir>
  receipt render <receipt.json|dir> [--html] [--out <file>]
  receipt badge <receipt.json|dir> [--out <badge.svg>] [--html <receipt.html>]
  receipt replay <receipt.json|dir> [--keep]
  receipt import-t3 --thread <id> | --input <file> [--out <dir>] [--cwd <dir>]
  receipt list [paths...] [--json]
  receipt demo [--out <dir>] [--no-open]
  receipt open [receipt.json|dir]
  receipt --version

Every command that records work accepts --receipt <dir> or --receipt-root <dir>.
Try \`receipt demo\` to see a real receipt in under a minute.
`;
}

async function detectTty(cwd: string): Promise<string | undefined> {
  try {
    const result = await runProcess(["tty"], { cwd });
    const out = new TextDecoder().decode(result.stdout).trim();
    return out.startsWith("/dev/") ? out : undefined;
  } catch {
    return undefined;
  }
}

async function openActiveReceipt(flags: Flags): Promise<ReceiptSession> {
  const receiptDir = flagString(flags, "receipt");
  if (receiptDir !== undefined) {
    return ReceiptSession.open(receiptDir);
  }
  const root = flagString(flags, "receipt-root");
  if (root !== undefined) {
    const absRoot = resolve(root);
    const id = (await readFile(join(absRoot, "current"), "utf8")).trim();
    return ReceiptSession.open(join(absRoot, id));
  }
  return ReceiptSession.findActive(process.cwd());
}

function readTaskText(value: string): string {
  if (existsSync(value) && statSync(value).isFile()) {
    return readFileSync(value, "utf8");
  }
  return value;
}

function parseHarness(value: string | undefined): AgentInfo["harness"] {
  const harness = value ?? "other";
  if (harness === "capy" || harness === "codex" || harness === "opencode" || harness === "t3code" || harness === "claude" || harness === "other") {
    return harness;
  }
  throw new Error(`Unknown harness: ${harness}`);
}

function parseStatus(value: string | undefined): "completed" | "failed" | "aborted" {
  const status = value ?? "completed";
  if (status === "completed" || status === "failed" || status === "aborted") return status;
  throw new Error(`Unknown status: ${status}`);
}

function parseRole(value: string | undefined): "agent" | "user" {
  const role = value ?? "agent";
  if (role === "agent" || role === "user") return role;
  throw new Error(`Unknown role: ${role}`);
}

async function writeOutput(content: string, out: string | undefined): Promise<void> {
  if (out !== undefined) {
    await Bun.write(out, content);
    process.stderr.write(`${ui.dim("wrote")} ${out}\n`);
  } else {
    process.stdout.write(content);
  }
}

async function cmdInit(parsed: Parsed): Promise<void> {
  const taskValue = flagString(parsed.flags, "task");
  if (taskValue === undefined) throw new Error("receipt init needs --task <text|file>");
  const prompt = readTaskText(taskValue);
  const cwd = process.cwd();
  const repo = flagString(parsed.flags, "repo") ?? ".";
  const baseRef = flagString(parsed.flags, "base") ?? "HEAD";
  const baseCommit = await resolveCommit(cwd, baseRef);
  const harness = parseHarness(flagString(parsed.flags, "harness"));
  const model = flagString(parsed.flags, "model") ?? "unknown";
  const reasoningEffort = flagString(parsed.flags, "reasoning");
  const sessionId = flagString(parsed.flags, "session-id");
  const title = flagString(parsed.flags, "title");
  const receiptRoot = flagString(parsed.flags, "receipt-root") ?? ".receipt";
  const tty = flagString(parsed.flags, "tty") ?? (await detectTty(cwd));
  const agent: AgentInfo = { harness, model };
  if (reasoningEffort !== undefined) agent.reasoningEffort = reasoningEffort;
  if (sessionId !== undefined) agent.sessionId = sessionId;
  const session = await initReceipt({
    task: { prompt, repo, baseCommit },
    agent,
    cwd,
    receiptRoot,
    title,
    tty,
  });
  process.stdout.write(`${ui.dim("receipt")} ${ui.bold(session.id)}\n`);
  process.stdout.write(`${ui.dim("dir")}     ${session.dir}\n`);
}

async function cmdWrap(parsed: Parsed): Promise<void> {
  if (parsed.rest.length === 0) throw new Error("receipt wrap needs a command after --");
  const taskValue = flagString(parsed.flags, "task");
  if (taskValue === undefined) throw new Error("receipt wrap needs --task <text|file>");
  const prompt = readTaskText(taskValue);
  const cwd = process.cwd();
  const repo = flagString(parsed.flags, "repo") ?? ".";
  const baseRef = flagString(parsed.flags, "base") ?? "HEAD";
  const baseCommit = await resolveCommit(cwd, baseRef);
  const harness = parseHarness(flagString(parsed.flags, "harness"));
  const model = flagString(parsed.flags, "model") ?? "unknown";
  const reasoningEffort = flagString(parsed.flags, "reasoning");
  const sessionId = flagString(parsed.flags, "session-id");
  const title = flagString(parsed.flags, "title");
  const receiptRoot = flagString(parsed.flags, "receipt-root") ?? ".receipt";
  const tty = flagString(parsed.flags, "tty") ?? (await detectTty(cwd));
  const agent: AgentInfo = { harness, model };
  if (reasoningEffort !== undefined) agent.reasoningEffort = reasoningEffort;
  if (sessionId !== undefined) agent.sessionId = sessionId;
  const session = await initReceipt({
    task: { prompt, repo, baseCommit },
    agent,
    cwd,
    receiptRoot,
    title,
    tty,
  });
  process.stdout.write(`${ui.dim("receipt")} ${ui.bold(session.id)}\n`);
  process.stdout.write(`${ui.dim("dir")}     ${session.dir}\n`);

  const timeoutSeconds = flagNumber(parsed.flags, "timeout");
  const timeoutMs = timeoutSeconds === undefined ? undefined : timeoutSeconds * 1000;
  const commandEvent = await recordCommand(session, {
    argv: parsed.rest,
    cwd: session.cwd,
    timeoutMs,
  });
  if (!flagBool(parsed.flags, "quiet")) {
    const stdout = new TextDecoder().decode(await session.readArtifact(commandEvent.stdout));
    const stderr = new TextDecoder().decode(await session.readArtifact(commandEvent.stderr));
    if (stdout.length > 0) process.stdout.write(stdout);
    if (stderr.length > 0) process.stderr.write(stderr);
  }
  const commandExit = commandEvent.exitCode === 0 ? ui.green(`exit ${commandEvent.exitCode}`) : ui.red(`exit ${commandEvent.exitCode}`);
  process.stderr.write(`${commandExit} · ${ui.dim(`${commandEvent.durationMs}ms`)}\n`);

  const diffEvent = await recordDiff(session, { baseCommit: session.task.baseCommit, cwd: session.cwd });
  process.stdout.write(
    `${ui.dim("diff")} ${diffEvent.filesChanged} files, ${ui.green(`+${diffEvent.insertions}`)} ${ui.red(`-${diffEvent.deletions}`)}\n`,
  );

  let testEvent: TestEvent | undefined;
  const testCommand = flagString(parsed.flags, "test");
  if (testCommand !== undefined) {
    testEvent = await recordTest(session, {
      argv: ["sh", "-c", testCommand],
      cwd: session.cwd,
      timeoutMs,
    });
    const output = new TextDecoder().decode(await session.readArtifact(testEvent.output));
    if (output.length > 0) process.stdout.write(output);
    const failed = testEvent.failed > 0 ? ui.red(`${testEvent.failed} failed`) : `${testEvent.failed} failed`;
    process.stderr.write(
      `${ui.dim("tests")} ${testEvent.passed} passed, ${failed}, ${testEvent.skipped} skipped · exit ${testEvent.exitCode}\n`,
    );
  }

  const failedExit = commandEvent.exitCode !== 0 ? commandEvent.exitCode : (testEvent?.exitCode ?? 0);
  const status = failedExit === 0 ? "completed" : "failed";
  const summaryParts = [`Wrapped command exited ${commandEvent.exitCode}.`];
  if (testEvent !== undefined) {
    summaryParts.push(`Tests exited ${testEvent.exitCode} (${testEvent.passed} passed, ${testEvent.failed} failed, ${testEvent.skipped} skipped).`);
  }
  summaryParts.push(`Diff: ${diffEvent.filesChanged} files, +${diffEvent.insertions} -${diffEvent.deletions}.`);
  const summary = flagString(parsed.flags, "summary") ?? summaryParts.join(" ");
  const receipt = await finishReceipt(session, { status, summary });
  const verified = await verifyReceipt(join(session.dir, "receipt.json"));
  if (verified.ok) {
    const html = await renderReceiptHtml(verified.receipt, { receiptDir: verified.receiptDir, verified: true });
    await Bun.write(join(session.dir, "receipt.html"), html);
  }
  process.stdout.write(`${ui.dim("receipt")} ${join(session.dir, "receipt.json")}\n`);
  process.stdout.write(`${ui.dim("html")}    ${join(session.dir, "receipt.html")}\n`);
  process.stdout.write(`${ui.dim("hash")}    ${receipt.hash}\n`);
  if (failedExit !== 0) process.exitCode = failedExit;
}

async function cmdRun(parsed: Parsed): Promise<void> {
  if (parsed.rest.length === 0) throw new Error("receipt run needs a command after --");
  const session = await openActiveReceipt(parsed.flags);
  const timeoutSeconds = flagNumber(parsed.flags, "timeout");
  const event = await recordCommand(session, {
    argv: parsed.rest,
    cwd: session.cwd,
    timeoutMs: timeoutSeconds === undefined ? undefined : timeoutSeconds * 1000,
  });
  if (!flagBool(parsed.flags, "quiet")) {
    const stdout = new TextDecoder().decode(await session.readArtifact(event.stdout));
    const stderr = new TextDecoder().decode(await session.readArtifact(event.stderr));
    if (stdout.length > 0) process.stdout.write(stdout);
    if (stderr.length > 0) process.stderr.write(stderr);
  }
  const exit = event.exitCode === 0 ? ui.green(`exit ${event.exitCode}`) : ui.red(`exit ${event.exitCode}`);
  process.stderr.write(`${exit} · ${ui.dim(`${event.durationMs}ms`)}\n`);
  if (event.exitCode !== 0) process.exitCode = event.exitCode;
}

async function cmdTest(parsed: Parsed): Promise<void> {
  if (parsed.rest.length === 0) throw new Error("receipt test needs a command after --");
  const session = await openActiveReceipt(parsed.flags);
  const timeoutSeconds = flagNumber(parsed.flags, "timeout");
  const event = await recordTest(session, {
    argv: parsed.rest,
    cwd: session.cwd,
    timeoutMs: timeoutSeconds === undefined ? undefined : timeoutSeconds * 1000,
    passed: flagNumber(parsed.flags, "passed"),
    failed: flagNumber(parsed.flags, "failed"),
    skipped: flagNumber(parsed.flags, "skipped"),
  });
  const output = new TextDecoder().decode(await session.readArtifact(event.output));
  if (output.length > 0) process.stdout.write(output);
  const failed = event.failed > 0 ? ui.red(`${event.failed} failed`) : `${event.failed} failed`;
  process.stderr.write(
    `${ui.dim("tests")} ${event.passed} passed, ${failed}, ${event.skipped} skipped · exit ${event.exitCode}\n`,
  );
  if (event.exitCode !== 0) process.exitCode = event.exitCode;
}

async function cmdDiff(parsed: Parsed): Promise<void> {
  const session = await openActiveReceipt(parsed.flags);
  const base = flagString(parsed.flags, "base") ?? session.task.baseCommit;
  const event = await recordDiff(session, { baseCommit: base, cwd: session.cwd });
  process.stdout.write(
    `${ui.dim("diff")} ${event.filesChanged} files, ${ui.green(`+${event.insertions}`)} ${ui.red(`-${event.deletions}`)}\n${ui.dim("patch")} ${event.patch.path}\n`,
  );
}

async function cmdShot(parsed: Parsed): Promise<void> {
  const session = await openActiveReceipt(parsed.flags);
  const mediaValue = flagString(parsed.flags, "media");
  if (mediaValue !== undefined && mediaValue !== "image" && mediaValue !== "video") {
    throw new Error("--media must be image or video");
  }
  const media = mediaValue as "image" | "video" | undefined;
  const out = flagString(parsed.flags, "out");
  let path: string | undefined = out;
  if (parsed.rest.length > 0) {
    const command = await recordCommand(session, { argv: parsed.rest, cwd: session.cwd });
    if (command.exitCode !== 0) {
      throw new Error(`screenshot command failed with exit ${command.exitCode}`);
    }
    if (path === undefined) {
      path = new TextDecoder().decode(await session.readArtifact(command.stdout)).trim();
    }
  } else if (path === undefined && parsed.positionals[0] !== undefined) {
    path = parsed.positionals[0];
  }
  if (path === undefined || path.length === 0) {
    throw new Error("receipt shot needs a path, --out <path>, or a command that prints the path");
  }
  const event = await recordScreenshot(session, { path, media });
  process.stdout.write(`${ui.dim("shot")} ${event.file.path} ${event.width}x${event.height}\n`);
}

async function cmdNote(parsed: Parsed): Promise<void> {
  const session = await openActiveReceipt(parsed.flags);
  const message = flagString(parsed.flags, "message");
  if (message === undefined) throw new Error("receipt note needs --message <text>");
  const event = await recordNote(session, { role: parseRole(flagString(parsed.flags, "role")), text: message });
  process.stdout.write(`${ui.dim("noted")} ${event.role}\n`);
}

async function cmdToken(parsed: Parsed): Promise<void> {
  const session = await openActiveReceipt(parsed.flags);
  const input = flagNumber(parsed.flags, "input");
  const output = flagNumber(parsed.flags, "output");
  if (input === undefined || output === undefined) {
    throw new Error("receipt token needs --input and --output");
  }
  const event = await recordTokenUsage(session, {
    input,
    output,
    cacheRead: flagNumber(parsed.flags, "cache-read"),
    cacheWrite: flagNumber(parsed.flags, "cache-write"),
    reasoning: flagNumber(parsed.flags, "reasoning"),
    costUsd: flagNumber(parsed.flags, "cost") ?? null,
  });
  process.stdout.write(`${ui.dim("tokens")} ${event.input} in / ${event.output} out\n`);
}

async function cmdWait(parsed: Parsed): Promise<void> {
  const session = await openActiveReceipt(parsed.flags);
  const reason = flagString(parsed.flags, "reason") ?? "Waiting for input";
  await waitForUser(session, reason);
  process.stdout.write(`${ui.yellow("waiting")} ${reason}\n`);
}

async function cmdResume(parsed: Parsed): Promise<void> {
  const session = await openActiveReceipt(parsed.flags);
  await resume(session);
  process.stdout.write(`${ui.green("running")}\n`);
}

async function cmdFinish(parsed: Parsed): Promise<void> {
  const session = await openActiveReceipt(parsed.flags);
  const status = parseStatus(flagString(parsed.flags, "status"));
  const lastNote = [...session.events].reverse().find((event) => event.kind === "note");
  const summary =
    flagString(parsed.flags, "summary") ??
    (lastNote?.kind === "note" ? lastNote.text : "Session finished.");
  const receipt = await finishReceipt(session, { status, summary });
  process.stdout.write(`${ui.dim("receipt")} ${join(session.dir, "receipt.json")}\n`);
  process.stdout.write(`${ui.dim("hash")}    ${receipt.hash}\n`);
}

async function cmdVerify(parsed: Parsed): Promise<void> {
  const path = parsed.positionals[0];
  if (path === undefined) throw new Error("receipt verify needs a receipt path");
  const result = await verifyReceipt(path);
  if (result.ok) {
    process.stdout.write(`${ui.green("verified")} ${ui.bold(result.receipt.id)}\n`);
    process.stdout.write(`${ui.dim("hash")}     ${result.receipt.hash}\n`);
    return;
  }
  process.stderr.write(`${ui.red("failed")} ${path}\n`);
  for (const error of result.errors) {
    process.stderr.write(`  ${ui.red(error.code)}: ${error.message}\n`);
  }
  process.exitCode = 1;
}

async function cmdRender(parsed: Parsed): Promise<void> {
  const path = parsed.positionals[0];
  if (path === undefined) throw new Error("receipt render needs a receipt path");
  const result = await verifyReceipt(path);
  if (!result.ok) {
    for (const error of result.errors) {
      process.stderr.write(`${error.code}: ${error.message}\n`);
    }
    process.exitCode = 1;
    return;
  }
  const content = flagBool(parsed.flags, "html")
    ? await renderReceiptHtml(result.receipt, { receiptDir: result.receiptDir, verified: true })
    : renderReceipt(result.receipt);
  await writeOutput(content, flagString(parsed.flags, "out"));
}

async function cmdBadge(parsed: Parsed): Promise<void> {
  const path = parsed.positionals[0];
  if (path === undefined) throw new Error("receipt badge needs a receipt path");
  const result = await verifyReceipt(path);
  let receipt: Receipt;
  if (result.ok) {
    receipt = result.receipt;
  } else {
    const receiptJsonPath = resolve(path).endsWith(".json") ? resolve(path) : join(resolve(path), "receipt.json");
    try {
      receipt = JSON.parse(await readFile(receiptJsonPath, "utf8")) as Receipt;
    } catch {
      for (const error of result.errors) {
        process.stderr.write(`${error.code}: ${error.message}\n`);
      }
      process.exitCode = 1;
      return;
    }
  }
  const receiptDir = result.receiptDir;
  const badgePath = resolve(flagString(parsed.flags, "out") ?? join(receiptDir, "badge.svg"));
  const htmlPath = resolve(flagString(parsed.flags, "html") ?? join(receiptDir, "receipt.html"));
  await Bun.write(badgePath, renderBadge(receipt, { verified: result.ok }));
  await Bun.write(htmlPath, await renderReceiptHtml(receipt, { receiptDir, verified: result.ok }));
  const badgeRel = relative(process.cwd(), badgePath);
  const htmlRel = relative(process.cwd(), htmlPath);
  process.stdout.write(`${ui.dim("badge")} ${badgeRel}\n`);
  process.stdout.write(`${ui.dim("html")}  ${htmlRel}\n`);
  process.stdout.write(`[![receipt](${badgeRel})](${htmlRel})\n`);
}

async function cmdReplay(parsed: Parsed): Promise<void> {
  const path = parsed.positionals[0];
  if (path === undefined) throw new Error("receipt replay needs a receipt path");
  const result = await replayReceipt(path, { keep: flagBool(parsed.flags, "keep") });
  process.stdout.write(`${ui.bold("replay")} ${ui.dim(result.receiptId)}\n`);
  if (result.error !== undefined) {
    process.stderr.write(`${ui.red(result.error)}\n`);
  }
  for (const step of result.steps) {
    const exit = step.exitCodeMatch
      ? ui.green("ok")
      : ui.red(`expected ${step.expectedExitCode}, got ${step.actualExitCode}`);
    const output = step.outputMatch ? ui.green("ok") : ui.red("mismatch");
    process.stdout.write(
      `  ${ui.dim(step.kind)} $ ${step.argv.join(" ")} · exit ${exit} · output ${output} · ${ui.dim(`${step.durationMs}ms`)}\n`,
    );
  }
  process.stdout.write(result.ok ? `${ui.green("replay ok")}\n` : `${ui.red("replay failed")}\n`);
  if (!result.ok) process.exitCode = 1;
}

async function cmdImportT3(parsed: Parsed): Promise<void> {
  const threadId = flagString(parsed.flags, "thread");
  const inputPath = flagString(parsed.flags, "input");
  if (threadId === undefined && inputPath === undefined) {
    throw new Error("receipt import-t3 needs --thread <id> or --input <file>");
  }
  const outDir = flagString(parsed.flags, "out") ?? ".receipt";
  const cwd = flagString(parsed.flags, "cwd");
  const receipt = await importT3Thread({ threadId, inputPath, outDir, cwd });
  const receiptDir = join(resolve(outDir), receipt.id);
  process.stdout.write(`${ui.dim("receipt")} ${join(receiptDir, "receipt.json")}\n`);
  process.stdout.write(`${ui.dim("hash")}    ${receipt.hash}\n`);
}

type ListedReceipt = {
  id: string;
  state: string;
  title: string;
  model: string;
  harness: string;
  tests: string;
  diff: string;
  at: string;
  path: string;
  kind: "receipt" | "session";
};

function pad(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - text.length));
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1))}…`;
}

function defaultListPaths(): string[] {
  const paths: string[] = [];
  if (existsSync(".receipt")) paths.push(".receipt");
  const home = process.env.HOME ?? "";
  if (home.length > 0) {
    const globalSessions = join(home, ".receipt/sessions");
    if (existsSync(globalSessions)) paths.push(globalSessions);
    const capyReceipts = join(home, ".capy/receipts");
    if (existsSync(capyReceipts)) paths.push(capyReceipts);
  }
  if (paths.length === 0) paths.push(".receipt");
  return paths;
}

async function readListedReceipt(file: string): Promise<ListedReceipt | undefined> {
  const dir = dirname(file);
  if (basename(file) === "status.json") {
    try {
      const status = JSON.parse(await readFile(file, "utf8")) as ReceiptStatus;
      let session: SessionFile | undefined;
      try {
        session = JSON.parse(await readFile(join(dir, "session.json"), "utf8")) as SessionFile;
      } catch {
        session = undefined;
      }
      return {
        id: status.id,
        state: status.state,
        title: status.title,
        model: session?.agent.model ?? "unknown",
        harness: session?.agent.harness ?? "other",
        tests: "—",
        diff: "—",
        at: status.updatedAt,
        path: dir,
        kind: "session",
      };
    } catch {
      return undefined;
    }
  }
  try {
    const receipt = JSON.parse(await readFile(file, "utf8")) as Receipt;
    if (receipt.schemaVersion !== 1 || receipt.summary === undefined) return undefined;
    const tests = receipt.summary.tests;
    const diff = receipt.summary.diff;
    return {
      id: receipt.id,
      state: receipt.summary.status,
      title: receipt.task.prompt,
      model: receipt.agent.model,
      harness: receipt.agent.harness,
      tests: `${tests.passed} passed, ${tests.failed} failed`,
      diff: `${diff.filesChanged} files, +${diff.insertions} -${diff.deletions}`,
      at: receipt.createdAt,
      path: dir,
      kind: "receipt",
    };
  } catch {
    return undefined;
  }
}

async function listReceipts(paths: string[]): Promise<ListedReceipt[]> {
  const files = new Set<string>();
  for (const path of paths) {
    const abs = resolve(path);
    const info = await stat(abs).catch(() => undefined);
    if (info === undefined) continue;
    if (info.isFile()) {
      files.add(abs);
      continue;
    }
    const receiptJson = join(abs, "receipt.json");
    const statusJson = join(abs, "status.json");
    if (existsSync(receiptJson)) {
      files.add(receiptJson);
      continue;
    }
    if (existsSync(statusJson)) {
      files.add(statusJson);
      continue;
    }
    const children = await readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const childDir = join(abs, child.name);
      const childReceipt = join(childDir, "receipt.json");
      const childStatus = join(childDir, "status.json");
      if (existsSync(childReceipt)) {
        files.add(childReceipt);
      } else if (existsSync(childStatus)) {
        files.add(childStatus);
      }
    }
  }
  const rows: ListedReceipt[] = [];
  for (const file of files) {
    const row = await readListedReceipt(file);
    if (row !== undefined) rows.push(row);
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  return rows;
}

async function cmdList(parsed: Parsed): Promise<void> {
  const paths = parsed.positionals.length > 0 ? parsed.positionals : defaultListPaths();
  const rows = await listReceipts(paths);
  if (flagBool(parsed.flags, "json")) {
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    return;
  }
  if (rows.length === 0) {
    process.stdout.write("No receipts found.\n");
    process.stdout.write(`${ui.dim("try")} receipt demo\n`);
    return;
  }
  const header = ["ID", "TITLE", "STATE", "MODEL", "HARNESS", "TESTS", "DIFF", "WHEN", "PATH"];
  const tableRows = rows.map((row) => [
    row.id.slice(0, 8),
    truncate(row.title, 36),
    row.state,
    truncate(row.model, 24),
    row.harness,
    row.tests,
    row.diff,
    row.at.slice(0, 19).replace("T", " "),
    truncate(relative(process.cwd(), row.path) || ".", 48),
  ]);
  const widths = header.map((title, index) =>
    Math.max(title.length, ...tableRows.map((row) => row[index]?.length ?? 0)),
  );
  const renderLine = (cells: string[]): string =>
    cells.map((cell, index) => pad(cell, widths[index] ?? 0)).join("  ");
  process.stdout.write(`${ui.dim(renderLine(header))}\n`);
  for (const cells of tableRows) {
    const state = cells[2] ?? "";
    const stateWidth = widths[2] ?? 0;
    const coloredState =
      state === "completed" || state === "done"
        ? ui.green(pad(state, stateWidth))
        : state === "failed" || state === "aborted"
          ? ui.red(pad(state, stateWidth))
          : ui.yellow(pad(state, stateWidth));
    const rendered = cells.map((cell, index) =>
      index === 2 ? coloredState : pad(cell, widths[index] ?? 0),
    );
    process.stdout.write(`${rendered.join("  ")}\n`);
  }
  process.stdout.write(`\n${ui.dim(`${rows.length} ${rows.length === 1 ? "receipt" : "receipts"}`)}\n`);
}

async function openPath(path: string): Promise<void> {
  const argv =
    process.platform === "darwin"
      ? ["open", path]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", path]
        : ["xdg-open", path];
  try {
    const proc = Bun.spawn(argv, { stdout: "ignore", stderr: "ignore" });
    await proc.exited;
  } catch {
    // The path is printed by the caller, so a missing opener is not fatal.
  }
}

async function cmdOpen(parsed: Parsed): Promise<void> {
  const path = parsed.positionals[0];
  let target: string;
  if (path === undefined) {
    const rows = await listReceipts([".receipt"]);
    const newest = rows.find((row) => row.kind === "receipt");
    if (newest === undefined) {
      throw new Error("No receipts found. Try `receipt demo` or `receipt wrap --task ... -- <command>`.");
    }
    target = newest.path;
  } else {
    target = resolve(path);
  }
  const info = await stat(target).catch(() => undefined);
  if (info === undefined) throw new Error(`No such receipt: ${path}`);
  const dir = info.isDirectory() ? target : dirname(target);
  const receiptJson = join(dir, "receipt.json");
  const htmlPath = join(dir, "receipt.html");
  if (existsSync(receiptJson)) {
    const result = await verifyReceipt(receiptJson);
    if (!result.ok) {
      for (const error of result.errors) {
        process.stderr.write(`${error.code}: ${error.message}\n`);
      }
      process.exitCode = 1;
      return;
    }
    if (!existsSync(htmlPath)) {
      await Bun.write(
        htmlPath,
        await renderReceiptHtml(result.receipt, { receiptDir: result.receiptDir, verified: true }),
      );
    }
    await openPath(htmlPath);
    process.stdout.write(`${ui.dim("opened")} ${htmlPath}\n`);
    return;
  }
  if (existsSync(htmlPath)) {
    await openPath(htmlPath);
    process.stdout.write(`${ui.dim("opened")} ${htmlPath}\n`);
    return;
  }
  await openPath(dir);
  process.stdout.write(`${ui.dim("opened")} ${dir}\n`);
}

async function runGit(args: string[], cwd: string): Promise<void> {
  const result = await runProcess(["git", ...args], { cwd });
  if (result.exitCode !== 0) {
    const stderr = new TextDecoder().decode(result.stderr).trim();
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
}

async function cmdDemo(parsed: Parsed): Promise<void> {
  const outDir = flagString(parsed.flags, "out");
  const demoRoot = outDir !== undefined ? resolve(outDir) : await mkdtemp(join(tmpdir(), "receipt-demo-"));
  const repoDir = join(demoRoot, "repo");
  const receiptRoot = join(demoRoot, ".receipt");
  await mkdir(repoDir, { recursive: true });
  await runGit(["init", "-q"], repoDir);
  await Bun.write(join(repoDir, "hello.txt"), "hello\n");
  await runGit(["add", "hello.txt"], repoDir);
  await runGit(
    ["-c", "user.name=Receipt", "-c", "user.email=receipt@example.com", "commit", "-qm", "init"],
    repoDir,
  );
  const baseResult = await runProcess(["git", "rev-parse", "HEAD"], { cwd: repoDir });
  const baseCommit = new TextDecoder().decode(baseResult.stdout).trim();
  const session = await initReceipt({
    task: { prompt: "Add a greeting to hello.txt", repo: ".", baseCommit },
    agent: { harness: "opencode", model: "demo-model" },
    cwd: repoDir,
    receiptRoot,
    title: "Add a greeting",
  });
  await recordCommand(session, {
    argv: ["sh", "-c", "printf 'hello\\nworld\\n' > hello.txt"],
    cwd: repoDir,
  });
  await recordDiff(session, { baseCommit, cwd: repoDir });
  await recordTest(session, {
    argv: ["sh", "-c", "grep -q world hello.txt && echo '1 passed'"],
    cwd: repoDir,
  });
  await recordNote(session, {
    role: "agent",
    text: "Added a greeting to hello.txt and verified it.",
  });
  const receipt = await finishReceipt(session, {
    status: "completed",
    summary: "Added a greeting to hello.txt.",
  });
  const verified = await verifyReceipt(join(session.dir, "receipt.json"));
  const htmlPath = join(session.dir, "receipt.html");
  if (verified.ok) {
    await Bun.write(
      htmlPath,
      await renderReceiptHtml(verified.receipt, { receiptDir: verified.receiptDir, verified: true }),
    );
  }
  process.stdout.write(`${ui.dim("receipt")} ${session.id}\n`);
  process.stdout.write(`${ui.dim("dir")}     ${session.dir}\n`);
  process.stdout.write(`${ui.dim("html")}    ${htmlPath}\n`);
  process.stdout.write(`${ui.dim("hash")}    ${receipt.hash}\n`);
  if (!flagBool(parsed.flags, "no-open")) {
    await openPath(htmlPath);
  }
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
    case "init":
      await cmdInit(parsed);
      break;
    case "wrap":
      await cmdWrap(parsed);
      break;
    case "run":
      await cmdRun(parsed);
      break;
    case "test":
      await cmdTest(parsed);
      break;
    case "diff":
      await cmdDiff(parsed);
      break;
    case "shot":
      await cmdShot(parsed);
      break;
    case "note":
      await cmdNote(parsed);
      break;
    case "token":
      await cmdToken(parsed);
      break;
    case "wait":
      await cmdWait(parsed);
      break;
    case "resume":
      await cmdResume(parsed);
      break;
    case "finish":
      await cmdFinish(parsed);
      break;
    case "verify":
      await cmdVerify(parsed);
      break;
    case "render":
      await cmdRender(parsed);
      break;
    case "badge":
      await cmdBadge(parsed);
      break;
    case "replay":
      await cmdReplay(parsed);
      break;
    case "import-t3":
      await cmdImportT3(parsed);
      break;
    case "list":
      await cmdList(parsed);
      break;
    case "demo":
      await cmdDemo(parsed);
      break;
    case "open":
      await cmdOpen(parsed);
      break;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
