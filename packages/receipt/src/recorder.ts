import { readFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import { git, gitOrThrow, parseShortstat, resolveCommit } from "./adapters/git.ts";
import { runProcess } from "./adapters/process.ts";
import { renderReceipt } from "./render.ts";
import { collectArtifacts, ReceiptSession, writeJsonAtomic } from "./store.ts";
import {
  asSha256,
  type CommandEvent,
  type CommandInput,
  type DiffEvent,
  type DiffInput,
  type FinishInput,
  type NoteEvent,
  type NoteInput,
  type Receipt,
  type ReceiptEvent,
  type ReceiptSummary,
  type ScreenshotEvent,
  type ScreenshotInput,
  type SessionEndEvent,
  type TestEvent,
  type TestInput,
  type TokenUsageEvent,
  type TokenUsageInput,
  type WaitEvent,
} from "./types.ts";

function now(): string {
  return new Date().toISOString();
}

function assertOpen(session: ReceiptSession): void {
  const last = session.events.at(-1);
  if (last?.kind === "session_end") {
    throw new Error("Receipt is already finished.");
  }
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export function combineOutput(stdout: Uint8Array, stderr: Uint8Array): string {
  const out = decode(stdout);
  const err = decode(stderr);
  if (err.length === 0) return out;
  if (out.length === 0) return err;
  return `${out}\n--- stderr ---\n${err}`;
}

function parseCount(output: string, pattern: RegExp): number | undefined {
  const match = pattern.exec(output);
  if (match === null) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
}

function mediaTypeForPath(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".mp4":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".webm":
      return "video/webm";
    case ".txt":
    case ".log":
      return "text/plain";
    case ".json":
      return "application/json";
    case ".patch":
    case ".diff":
      return "text/x-diff";
    default:
      return "application/octet-stream";
  }
}

function imageSize(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
      }
      const length = (bytes[offset + 2] ?? 0) * 256 + (bytes[offset + 3] ?? 0);
      if (length < 2) break;
      offset += 2 + length;
    }
  }
  return { width: 0, height: 0 };
}

export async function initReceipt(input: Parameters<typeof ReceiptSession.init>[0]): Promise<ReceiptSession> {
  const session = await ReceiptSession.init(input);
  await session.append({
    kind: "session_start",
    at: session.createdAt,
    cwd: session.cwd,
    task: session.task,
    agent: session.agent,
  });
  await session.append({
    kind: "prompt",
    at: session.createdAt,
    text: session.task.prompt,
  });
  return session;
}

export async function recordCommand(session: ReceiptSession, input: CommandInput): Promise<CommandEvent> {
  assertOpen(session);
  const cwd = input.cwd ?? session.cwd;
  const result = await runProcess(input.argv, { cwd, timeoutMs: input.timeoutMs, env: input.env });
  const stdout = await session.writeArtifact("stdout.txt", result.stdout, "text/plain");
  const stderr = await session.writeArtifact("stderr.txt", result.stderr, "text/plain");
  const event: CommandEvent = {
    kind: "command",
    at: now(),
    argv: input.argv,
    cwd,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    stdout,
    stderr,
  };
  await session.append(event);
  return event;
}

export async function recordTest(session: ReceiptSession, input: TestInput): Promise<TestEvent> {
  assertOpen(session);
  const cwd = input.cwd ?? session.cwd;
  const result = await runProcess(input.argv, { cwd, timeoutMs: input.timeoutMs });
  const combined = combineOutput(result.stdout, result.stderr);
  const output = await session.writeArtifact("test-output.txt", combined, "text/plain");
  const parsedPassed = parseCount(combined, /(\d+)\s+(?:passed|pass)\b/i);
  const parsedFailed = parseCount(combined, /(\d+)\s+(?:failed|fail)\b/i);
  const parsedSkipped = parseCount(combined, /(\d+)\s+(?:skipped|skip|ignored)\b/i);
  const passed = input.passed ?? parsedPassed ?? (result.exitCode === 0 ? 1 : 0);
  const failed = input.failed ?? parsedFailed ?? (result.exitCode === 0 ? 0 : 1);
  const skipped = input.skipped ?? parsedSkipped ?? 0;
  const event: TestEvent = {
    kind: "test",
    at: now(),
    argv: input.argv,
    cwd,
    exitCode: result.exitCode,
    passed,
    failed,
    skipped,
    durationMs: result.durationMs,
    output,
  };
  await session.append(event);
  return event;
}

export async function recordDiff(session: ReceiptSession, input: DiffInput): Promise<DiffEvent> {
  assertOpen(session);
  const cwd = input.cwd ?? session.cwd;
  const baseCommit = await resolveCommit(cwd, input.baseCommit);
  const headCommit = await resolveCommit(cwd, "HEAD");
  const shortstat = await git(["diff", "--shortstat", baseCommit], cwd);
  if (shortstat.exitCode !== 0) {
    throw new Error(`git diff --shortstat failed: ${shortstat.stderr.trim()}`);
  }
  let patch = await gitOrThrow(["diff", "--binary", baseCommit], cwd);
  const stats = parseShortstat(shortstat.stdout);
  let filesChanged = stats.filesChanged;
  let insertions = stats.insertions;
  let deletions = stats.deletions;
  const untracked = await git(["ls-files", "--others", "--exclude-standard"], cwd);
  if (untracked.exitCode === 0) {
    const files = untracked.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    for (const file of files) {
      const fileDiff = await git(["diff", "--no-index", "--binary", "/dev/null", file], cwd);
      if (fileDiff.exitCode !== 0 && fileDiff.exitCode !== 1) continue;
      patch += fileDiff.stdout;
      const fileShortstat = await git(["diff", "--no-index", "--shortstat", "/dev/null", file], cwd);
      const fileStats = parseShortstat(fileShortstat.stdout);
      filesChanged += fileStats.filesChanged;
      insertions += fileStats.insertions;
      deletions += fileStats.deletions;
    }
  }
  const patchRef = await session.writeArtifact("changes.patch", patch, "text/x-diff");
  const event: DiffEvent = {
    kind: "diff",
    at: now(),
    baseCommit,
    headCommit,
    filesChanged,
    insertions,
    deletions,
    patch: patchRef,
  };
  await session.append(event);
  return event;
}

export async function recordScreenshot(session: ReceiptSession, input: ScreenshotInput): Promise<ScreenshotEvent> {
  assertOpen(session);
  const absPath = resolve(input.path);
  const bytes = new Uint8Array(await readFile(absPath));
  const media = input.media ?? (mediaTypeForPath(absPath).startsWith("video/") ? "video" : "image");
  const size = imageSize(bytes);
  const file = await session.writeArtifact(basename(absPath), bytes, mediaTypeForPath(absPath));
  const event: ScreenshotEvent = {
    kind: "screenshot",
    at: now(),
    file,
    width: input.width ?? size.width,
    height: input.height ?? size.height,
    media,
  };
  await session.append(event);
  return event;
}

export async function recordNote(session: ReceiptSession, input: NoteInput): Promise<NoteEvent> {
  assertOpen(session);
  const event: NoteEvent = {
    kind: "note",
    at: now(),
    role: input.role,
    text: input.text,
  };
  await session.append(event);
  return event;
}

export async function recordTokenUsage(session: ReceiptSession, input: TokenUsageInput): Promise<TokenUsageEvent> {
  assertOpen(session);
  const event: TokenUsageEvent = {
    kind: "token_usage",
    at: now(),
    input: input.input,
    output: input.output,
    cacheRead: input.cacheRead ?? 0,
    cacheWrite: input.cacheWrite ?? 0,
    reasoning: input.reasoning ?? 0,
    costUsd: input.costUsd ?? null,
  };
  await session.append(event);
  return event;
}

export async function waitForUser(session: ReceiptSession, reason: string): Promise<WaitEvent> {
  assertOpen(session);
  const event: WaitEvent = {
    kind: "wait",
    at: now(),
    reason,
  };
  await session.append(event);
  return event;
}

export async function resume(session: ReceiptSession): Promise<void> {
  assertOpen(session);
  await session.append({ kind: "resume", at: now() });
}

export function summarize(events: ReceiptEvent[]): ReceiptSummary {
  const first = events[0];
  const last = events.at(-1);
  const end = [...events].reverse().find((event): event is SessionEndEvent => event.kind === "session_end");
  const startMs = first ? Date.parse(first.at) : Number.NaN;
  const endMs = last ? Date.parse(last.at) : Number.NaN;
  const durationMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;

  let commands = 0;
  const tests = { passed: 0, failed: 0, skipped: 0 };
  let diff = { filesChanged: 0, insertions: 0, deletions: 0 };
  let screenshots = 0;
  let tokens: ReceiptSummary["tokens"] = null;
  let costUsd: number | null = null;

  for (const event of events) {
    switch (event.kind) {
      case "command":
        commands += 1;
        break;
      case "test":
        tests.passed += event.passed;
        tests.failed += event.failed;
        tests.skipped += event.skipped;
        break;
      case "diff":
        diff = {
          filesChanged: event.filesChanged,
          insertions: event.insertions,
          deletions: event.deletions,
        };
        break;
      case "screenshot":
        screenshots += 1;
        break;
      case "token_usage":
        tokens ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
        tokens.input += event.input;
        tokens.output += event.output;
        tokens.cacheRead += event.cacheRead;
        tokens.cacheWrite += event.cacheWrite;
        tokens.reasoning += event.reasoning;
        if (event.costUsd !== null) {
          costUsd = (costUsd ?? 0) + event.costUsd;
        }
        break;
      default:
        break;
    }
  }

  return {
    status: end?.status ?? "aborted",
    durationMs,
    commands,
    tests,
    diff,
    tokens,
    costUsd,
    screenshots,
    finalSummary: end?.summary ?? "",
  };
}

export function receiptHash(receipt: Omit<Receipt, "hash">): string {
  return sha256Hex(canonicalJson(receipt));
}

export async function finishReceipt(session: ReceiptSession, input: FinishInput): Promise<Receipt> {
  const last = session.events.at(-1);
  if (last?.kind !== "session_end") {
    const end: SessionEndEvent = {
      kind: "session_end",
      at: input.now ?? now(),
      status: input.status,
      summary: input.summary,
    };
    await session.append(end);
  }

  const summary = summarize(session.events);
  const artifacts = collectArtifacts(session.events);
  const withoutHash: Omit<Receipt, "hash"> = {
    schemaVersion: 1,
    id: session.id,
    createdAt: session.createdAt,
    task: session.task,
    agent: session.agent,
    events: session.events,
    summary,
    artifacts,
  };
  const receipt: Receipt = {
    ...withoutHash,
    hash: asSha256(receiptHash(withoutHash)),
  };

  await writeJsonAtomic(`${session.dir}/receipt.json`, receipt);
  const markdown = renderReceipt(receipt);
  await Bun.write(`${session.dir}/receipt.md`, markdown);
  return receipt;
}
