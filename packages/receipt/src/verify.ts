import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import { summarize } from "./recorder.ts";
import { collectArtifacts, isRecord } from "./store.ts";
import type {
  AgentInfo,
  ArtifactRef,
  Receipt,
  ReceiptEvent,
  ReceiptSummary,
  TaskRef,
  VerifyError,
  VerifyResult,
} from "./types.ts";

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function validateTaskRef(value: unknown): value is TaskRef {
  return (
    isRecord(value) &&
    isString(value.prompt) &&
    isString(value.repo) &&
    isString(value.baseCommit)
  );
}

function validateAgentInfo(value: unknown): value is AgentInfo {
  if (!isRecord(value)) return false;
  if (!isString(value.harness) || !isString(value.model)) return false;
  return ["capy", "codex", "opencode", "t3code", "claude", "other"].includes(value.harness);
}

function validateArtifact(value: unknown): value is ArtifactRef {
  return (
    isRecord(value) &&
    isString(value.path) &&
    isSha256(value.sha256) &&
    isNumber(value.bytes) &&
    isString(value.mediaType)
  );
}

function validateEvent(value: unknown): string | null {
  if (!isRecord(value)) return "event is not an object";
  if (!isString(value.kind)) return "event.kind is not a string";
  if (!isString(value.at)) return "event.at is not a string";
  switch (value.kind) {
    case "session_start":
      if (!isString(value.cwd)) return "session_start.cwd is not a string";
      if (!validateTaskRef(value.task)) return "session_start.task is invalid";
      if (!validateAgentInfo(value.agent)) return "session_start.agent is invalid";
      return null;
    case "prompt":
      return isString(value.text) ? null : "prompt.text is not a string";
    case "command":
      if (!isStringArray(value.argv)) return "command.argv is invalid";
      if (!isString(value.cwd)) return "command.cwd is not a string";
      if (!isNumber(value.exitCode)) return "command.exitCode is not a number";
      if (!isNumber(value.durationMs)) return "command.durationMs is not a number";
      if (!validateArtifact(value.stdout)) return "command.stdout is invalid";
      if (!validateArtifact(value.stderr)) return "command.stderr is invalid";
      return null;
    case "test":
      if (!isStringArray(value.argv)) return "test.argv is invalid";
      if (!isString(value.cwd)) return "test.cwd is not a string";
      if (!isNumber(value.exitCode)) return "test.exitCode is not a number";
      if (!isNumber(value.passed)) return "test.passed is not a number";
      if (!isNumber(value.failed)) return "test.failed is not a number";
      if (!isNumber(value.skipped)) return "test.skipped is not a number";
      if (!isNumber(value.durationMs)) return "test.durationMs is not a number";
      if (!validateArtifact(value.output)) return "test.output is invalid";
      return null;
    case "diff":
      if (!isString(value.baseCommit)) return "diff.baseCommit is not a string";
      if (!isString(value.headCommit)) return "diff.headCommit is not a string";
      if (!isNumber(value.filesChanged)) return "diff.filesChanged is not a number";
      if (!isNumber(value.insertions)) return "diff.insertions is not a number";
      if (!isNumber(value.deletions)) return "diff.deletions is not a number";
      if (!validateArtifact(value.patch)) return "diff.patch is invalid";
      return null;
    case "screenshot":
      if (!validateArtifact(value.file)) return "screenshot.file is invalid";
      if (!isNumber(value.width)) return "screenshot.width is not a number";
      if (!isNumber(value.height)) return "screenshot.height is not a number";
      if (value.media !== "image" && value.media !== "video") return "screenshot.media is invalid";
      return null;
    case "note":
      if (value.role !== "agent" && value.role !== "user") return "note.role is invalid";
      if (!isString(value.text)) return "note.text is not a string";
      return null;
    case "token_usage":
      if (!isNumber(value.input)) return "token_usage.input is not a number";
      if (!isNumber(value.output)) return "token_usage.output is not a number";
      if (!isNumber(value.cacheRead)) return "token_usage.cacheRead is not a number";
      if (!isNumber(value.cacheWrite)) return "token_usage.cacheWrite is not a number";
      if (!isNumber(value.reasoning)) return "token_usage.reasoning is not a number";
      if (value.costUsd !== null && !isNumber(value.costUsd)) return "token_usage.costUsd is invalid";
      return null;
    case "wait":
      return isString(value.reason) ? null : "wait.reason is not a string";
    case "resume":
      return null;
    case "session_end":
      if (value.status !== "completed" && value.status !== "failed" && value.status !== "aborted") {
        return "session_end.status is invalid";
      }
      if (!isString(value.summary)) return "session_end.summary is not a string";
      return null;
    default:
      return `unknown event kind: ${value.kind}`;
  }
}

function validateSummary(value: unknown): value is ReceiptSummary {
  if (!isRecord(value)) return false;
  if (value.status !== "completed" && value.status !== "failed" && value.status !== "aborted") return false;
  if (!isNumber(value.durationMs) || !isNumber(value.commands) || !isNumber(value.screenshots)) return false;
  if (!isRecord(value.tests)) return false;
  if (!isNumber(value.tests.passed) || !isNumber(value.tests.failed) || !isNumber(value.tests.skipped)) return false;
  if (!isRecord(value.diff)) return false;
  if (
    !isNumber(value.diff.filesChanged) ||
    !isNumber(value.diff.insertions) ||
    !isNumber(value.diff.deletions)
  ) {
    return false;
  }
  if (value.tokens !== null) {
    if (!isRecord(value.tokens)) return false;
    if (
      !isNumber(value.tokens.input) ||
      !isNumber(value.tokens.output) ||
      !isNumber(value.tokens.cacheRead) ||
      !isNumber(value.tokens.cacheWrite) ||
      !isNumber(value.tokens.reasoning)
    ) {
      return false;
    }
  }
  if (value.costUsd !== null && !isNumber(value.costUsd)) return false;
  if (!isString(value.finalSummary)) return false;
  return true;
}

function validateReceipt(value: unknown): { receipt: Receipt | null; errors: VerifyError[] } {
  const errors: VerifyError[] = [];
  if (!isRecord(value)) {
    return { receipt: null, errors: [{ code: "shape", message: "receipt is not an object" }] };
  }
  if (value.schemaVersion !== 1) {
    errors.push({ code: "schema_version", message: "schemaVersion must be 1" });
  }
  if (!isString(value.id)) errors.push({ code: "id", message: "id is not a string" });
  if (!isString(value.createdAt)) errors.push({ code: "created_at", message: "createdAt is not a string" });
  if (!validateTaskRef(value.task)) errors.push({ code: "task", message: "task is invalid" });
  if (!validateAgentInfo(value.agent)) errors.push({ code: "agent", message: "agent is invalid" });
  if (!Array.isArray(value.events)) {
    errors.push({ code: "events", message: "events is not an array" });
  } else {
    value.events.forEach((event, index) => {
      const error = validateEvent(event);
      if (error !== null) errors.push({ code: "event", message: `events[${index}]: ${error}` });
    });
  }
  if (!validateSummary(value.summary)) errors.push({ code: "summary", message: "summary is invalid" });
  if (!Array.isArray(value.artifacts)) {
    errors.push({ code: "artifacts", message: "artifacts is not an array" });
  } else {
    value.artifacts.forEach((artifact, index) => {
      if (!validateArtifact(artifact)) {
        errors.push({ code: "artifact", message: `artifacts[${index}] is invalid` });
      }
    });
  }
  if (!isSha256(value.hash)) errors.push({ code: "hash", message: "hash is not a sha256 hex string" });

  if (errors.length > 0) return { receipt: null, errors };
  return { receipt: value as Receipt, errors: [] };
}

function isSafeArtifactPath(path: string): boolean {
  if (!path.startsWith("artifacts/")) return false;
  if (path.includes("..")) return false;
  if (path.startsWith("/")) return false;
  return true;
}

export async function verifyReceipt(receiptPath: string): Promise<VerifyResult> {
  const resolved = resolve(receiptPath);
  const receiptJsonPath = resolved.endsWith(".json") ? resolved : join(resolved, "receipt.json");
  const receiptDir = dirname(receiptJsonPath);
  const errors: VerifyError[] = [];

  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(receiptJsonPath, "utf8")) as unknown;
  } catch (error) {
    return {
      ok: false,
      receiptDir,
      errors: [{ code: "read", message: error instanceof Error ? error.message : String(error) }],
    };
  }

  const validated = validateReceipt(raw);
  if (validated.receipt === null) {
    return { ok: false, receiptDir, errors: validated.errors };
  }
  const receipt = validated.receipt;

  const { hash, ...withoutHash } = receipt;
  const expectedHash = sha256Hex(canonicalJson(withoutHash));
  if (hash !== expectedHash) {
    errors.push({ code: "hash_mismatch", message: `hash mismatch: expected ${expectedHash}` });
  }

  const expectedSummary = summarize(receipt.events);
  if (canonicalJson(expectedSummary) !== canonicalJson(receipt.summary)) {
    errors.push({ code: "summary_mismatch", message: "summary does not match the events" });
  }

  const expectedArtifacts = collectArtifacts(receipt.events);
  if (canonicalJson(expectedArtifacts) !== canonicalJson(receipt.artifacts)) {
    errors.push({ code: "artifacts_mismatch", message: "artifacts do not match the events" });
  }

  const first = receipt.events[0];
  if (first?.kind !== "session_start") {
    errors.push({ code: "session_start", message: "first event must be session_start" });
  } else {
    if (canonicalJson(first.task) !== canonicalJson(receipt.task)) {
      errors.push({ code: "task_mismatch", message: "session_start.task does not match receipt.task" });
    }
    if (canonicalJson(first.agent) !== canonicalJson(receipt.agent)) {
      errors.push({ code: "agent_mismatch", message: "session_start.agent does not match receipt.agent" });
    }
  }

  const last = receipt.events.at(-1);
  if (last?.kind !== "session_end") {
    errors.push({ code: "session_end", message: "last event must be session_end" });
  }

  const eventsPath = join(receiptDir, "events.jsonl");
  if (existsSync(eventsPath)) {
    try {
      const lines = (await readFile(eventsPath, "utf8")).split("\n").filter((line) => line.trim() !== "");
      const parsed = lines.map((line) => JSON.parse(line) as unknown);
      if (canonicalJson(parsed) !== canonicalJson(receipt.events)) {
        errors.push({ code: "events_log_mismatch", message: "events.jsonl does not match receipt.events" });
      }
    } catch (error) {
      errors.push({
        code: "events_log",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  for (const artifact of receipt.artifacts) {
    if (!isSafeArtifactPath(artifact.path)) {
      errors.push({ code: "artifact_path", message: `unsafe artifact path: ${artifact.path}` });
      continue;
    }
    const absPath = join(receiptDir, artifact.path);
    try {
      const bytes = await readFile(absPath);
      const actualSha = sha256Hex(bytes);
      if (actualSha !== artifact.sha256) {
        errors.push({
          code: "artifact_hash",
          message: `${artifact.path}: sha256 mismatch (expected ${artifact.sha256}, got ${actualSha})`,
        });
      }
      if (bytes.byteLength !== artifact.bytes) {
        errors.push({
          code: "artifact_bytes",
          message: `${artifact.path}: byte count mismatch (expected ${artifact.bytes}, got ${bytes.byteLength})`,
        });
      }
    } catch (error) {
      errors.push({
        code: "artifact_missing",
        message: `${artifact.path}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, receiptDir, errors };
  }
  return { ok: true, receipt, receiptDir };
}

export function isReceiptEvent(value: unknown): value is ReceiptEvent {
  return validateEvent(value) === null;
}
