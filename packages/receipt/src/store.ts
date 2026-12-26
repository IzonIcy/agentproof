import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { sha256Hex } from "./canonical.ts";
import {
  asReceiptId,
  asSha256,
  type AgentInfo,
  type ArtifactRef,
  type InitReceiptInput,
  type ReceiptEvent,
  type ReceiptId,
  type ReceiptStatus,
  type SessionFile,
  type TaskRef,
} from "./types.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function firstLine(text: string): string {
  const line = text.split(/\r?\n/)[0]?.trim() ?? "";
  return line.length > 0 ? line.slice(0, 120) : "untitled";
}

export function sanitizeName(name: string): string {
  const cleaned = basename(name)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : "artifact";
}

export function collectArtifacts(events: ReceiptEvent[]): ArtifactRef[] {
  const byPath = new Map<string, ArtifactRef>();
  const add = (ref: ArtifactRef) => {
    byPath.set(ref.path, ref);
  };
  for (const event of events) {
    switch (event.kind) {
      case "command":
        add(event.stdout);
        add(event.stderr);
        break;
      case "test":
        add(event.output);
        break;
      case "diff":
        add(event.patch);
        break;
      case "screenshot":
        add(event.file);
        break;
      default:
        break;
    }
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temp = `${path}.tmp-${randomUUID()}`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temp, path);
}

export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

function isSessionFile(value: unknown): value is SessionFile {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.cwd === "string" &&
    typeof value.title === "string" &&
    isRecord(value.task) &&
    typeof value.task.prompt === "string" &&
    typeof value.task.repo === "string" &&
    typeof value.task.baseCommit === "string" &&
    isRecord(value.agent) &&
    typeof value.agent.harness === "string" &&
    typeof value.agent.model === "string"
  );
}

export class ReceiptSession {
  readonly id: ReceiptId;
  readonly dir: string;
  readonly cwd: string;
  readonly title: string;
  readonly tty: string | undefined;
  readonly task: TaskRef;
  readonly agent: AgentInfo;
  readonly createdAt: string;
  readonly events: ReceiptEvent[];
  artifacts: ArtifactRef[];

  private constructor(
    id: ReceiptId,
    dir: string,
    cwd: string,
    title: string,
    tty: string | undefined,
    task: TaskRef,
    agent: AgentInfo,
    createdAt: string,
    events: ReceiptEvent[],
  ) {
    this.id = id;
    this.dir = dir;
    this.cwd = cwd;
    this.title = title;
    this.tty = tty;
    this.task = task;
    this.agent = agent;
    this.createdAt = createdAt;
    this.events = events;
    this.artifacts = collectArtifacts(events);
  }

  static async init(input: InitReceiptInput): Promise<ReceiptSession> {
    const receiptRoot = resolve(input.receiptRoot ?? ".receipt");
    const id = asReceiptId(randomUUID());
    const createdAt = input.now ?? new Date().toISOString();
    const dir = join(receiptRoot, id);
    const title = input.title ?? firstLine(input.task.prompt);
    await mkdir(join(dir, "artifacts"), { recursive: true });

    const sessionFile: SessionFile = {
      id,
      createdAt,
      cwd: input.cwd,
      title,
      task: input.task,
      agent: input.agent,
    };
    if (input.tty !== undefined) {
      sessionFile.tty = input.tty;
    }
    await writeJsonAtomic(join(dir, "session.json"), sessionFile);
    await writeFile(join(dir, "events.jsonl"), "", "utf8");
    await writeJsonAtomic(join(dir, "status.json"), {
      id,
      title,
      state: "running",
      needsYou: false,
      updatedAt: createdAt,
      cwd: input.cwd,
      repo: input.task.repo,
    } satisfies ReceiptStatus);
    await writeFile(join(receiptRoot, "current"), `${id}\n`, "utf8");

    return new ReceiptSession(id, dir, input.cwd, title, input.tty, input.task, input.agent, createdAt, []);
  }

  static async open(dir: string): Promise<ReceiptSession> {
    const absDir = resolve(dir);
    const sessionRaw = await readJson(join(absDir, "session.json"));
    if (!isSessionFile(sessionRaw)) {
      throw new Error(`Invalid session file in ${absDir}`);
    }
    const eventsPath = join(absDir, "events.jsonl");
    const events: ReceiptEvent[] = [];
    if (existsSync(eventsPath)) {
      const text = await readFile(eventsPath, "utf8");
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        const parsed: unknown = JSON.parse(line);
        if (!isRecord(parsed) || typeof parsed.kind !== "string") {
          throw new Error(`Invalid event line in ${eventsPath}`);
        }
        events.push(parsed as ReceiptEvent);
      }
    }
    return new ReceiptSession(
      sessionRaw.id,
      absDir,
      sessionRaw.cwd,
      sessionRaw.title,
      sessionRaw.tty,
      sessionRaw.task,
      sessionRaw.agent,
      sessionRaw.createdAt,
      events,
    );
  }

  static async findActive(repoRoot: string): Promise<ReceiptSession> {
    const root = resolve(repoRoot, ".receipt");
    const currentPath = join(root, "current");
    if (!existsSync(currentPath)) {
      throw new Error(`No active receipt in ${root}. Run "receipt init" first.`);
    }
    const id = (await readFile(currentPath, "utf8")).trim();
    return ReceiptSession.open(join(root, id));
  }

  get receiptRoot(): string {
    return dirname(this.dir);
  }

  async append(event: ReceiptEvent): Promise<void> {
    this.events.push(event);
    this.artifacts = collectArtifacts(this.events);
    await appendFile(join(this.dir, "events.jsonl"), `${JSON.stringify(event)}\n`, "utf8");

    switch (event.kind) {
      case "wait":
        await this.writeStatus("waiting", true, event.at, event.reason);
        break;
      case "session_end":
        await this.writeStatus(event.status === "completed" ? "done" : event.status, false, event.at, event.summary);
        break;
      case "resume":
        await this.writeStatus("running", false, event.at);
        break;
      default:
        await this.writeStatus("running", false, event.at);
        break;
    }
  }

  async writeArtifact(name: string, data: Uint8Array | string, mediaType: string): Promise<ArtifactRef> {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const sha = asSha256(sha256Hex(bytes));
    const relPath = join("artifacts", `${sha}-${sanitizeName(name)}`);
    const absPath = join(this.dir, relPath);
    if (!existsSync(absPath)) {
      await writeFile(absPath, bytes);
    }
    return {
      path: relPath,
      sha256: sha,
      bytes: bytes.byteLength,
      mediaType,
    };
  }

  async readArtifact(ref: ArtifactRef): Promise<Uint8Array> {
    return new Uint8Array(await readFile(join(this.dir, ref.path)));
  }

  private async writeStatus(
    state: ReceiptStatus["state"],
    needsYou: boolean,
    at: string,
    summary?: string,
  ): Promise<void> {
    const status: ReceiptStatus = {
      id: this.id,
      title: this.title,
      state,
      needsYou,
      updatedAt: at,
      cwd: this.cwd,
      repo: this.task.repo,
    };
    if (this.tty !== undefined) {
      status.tty = this.tty;
    }
    if (summary !== undefined) {
      status.summary = summary;
    }
    await writeJsonAtomic(join(this.dir, "status.json"), status);
  }
}
