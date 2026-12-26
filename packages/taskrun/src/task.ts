import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { isRecord } from "../../receipt/src/index.ts";
import type { PassCondition, Task } from "./types.ts";

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`task.${key} must be a non-empty string`);
  }
  return value;
}

function optionalStringArray(record: Record<string, unknown>, key: string): string[] | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new Error(`task.${key} must be an array of strings`);
  }
  return value;
}

export function parsePassCondition(raw: unknown): PassCondition {
  if (!isRecord(raw)) {
    throw new Error("task.pass must be an object");
  }
  const argv = raw.argv;
  if (!Array.isArray(argv) || argv.length === 0 || !argv.every((entry) => typeof entry === "string")) {
    throw new Error("task.pass.argv must be a non-empty array of strings");
  }
  if (raw.kind === "command") {
    const expectedExitCode = raw.expectedExitCode;
    if (typeof expectedExitCode !== "number" || !Number.isFinite(expectedExitCode)) {
      throw new Error("task.pass.expectedExitCode must be a number");
    }
    return { kind: "command", argv, expectedExitCode };
  }
  if (raw.kind === "test") {
    const minPassed = raw.minPassed;
    if (minPassed !== undefined && (typeof minPassed !== "number" || !Number.isFinite(minPassed))) {
      throw new Error("task.pass.minPassed must be a number");
    }
    const condition: PassCondition = { kind: "test", argv };
    if (minPassed !== undefined) condition.minPassed = minPassed;
    return condition;
  }
  throw new Error("task.pass.kind must be command or test");
}

export function parseTask(raw: unknown): Task {
  if (!isRecord(raw)) {
    throw new Error("task file must be an object");
  }
  const id = requireString(raw, "id");
  const title = requireString(raw, "title");
  const repo = requireString(raw, "repo");
  const baseCommit = requireString(raw, "baseCommit");
  const prompt = requireString(raw, "prompt");
  const pass = parsePassCondition(raw.pass);
  const timeoutValue = raw.timeoutSeconds;
  let timeoutSeconds = 900;
  if (timeoutValue !== undefined) {
    if (typeof timeoutValue !== "number" || !Number.isFinite(timeoutValue) || timeoutValue <= 0) {
      throw new Error("task.timeoutSeconds must be a positive number");
    }
    timeoutSeconds = timeoutValue;
  }
  const setup = optionalStringArray(raw, "setup");
  const tags = optionalStringArray(raw, "tags");
  const task: Task = {
    id,
    title,
    repo,
    baseCommit,
    prompt,
    pass,
    timeoutSeconds,
  };
  if (setup !== undefined) task.setup = setup;
  if (tags !== undefined) task.tags = tags;
  return task;
}

export async function loadTask(path: string): Promise<Task> {
  const abs = resolve(path);
  const text = await readFile(abs, "utf8");
  const ext = extname(abs).toLowerCase();
  const raw: unknown = ext === ".yaml" || ext === ".yml" ? Bun.YAML.parse(text) : JSON.parse(text);
  return parseTask(raw);
}
