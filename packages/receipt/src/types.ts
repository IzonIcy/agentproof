export type ReceiptId = string & { readonly __brand: "ReceiptId" };
export type Sha256 = string & { readonly __brand: "Sha256" };

export function asReceiptId(value: string): ReceiptId {
  return value as ReceiptId;
}

export function asSha256(value: string): Sha256 {
  return value as Sha256;
}

export type TaskRef = {
  prompt: string;
  repo: string;
  baseCommit: string;
};

export type AgentInfo = {
  harness: "capy" | "codex" | "opencode" | "t3code" | "claude" | "other";
  model: string;
  reasoningEffort?: string;
  sessionId?: string;
};

export type ArtifactRef = {
  path: string;
  sha256: Sha256;
  bytes: number;
  mediaType: string;
};

export type TokenUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
};

export type ReceiptSummary = {
  status: "completed" | "failed" | "aborted";
  durationMs: number;
  commands: number;
  tests: { passed: number; failed: number; skipped: number };
  diff: { filesChanged: number; insertions: number; deletions: number };
  tokens: TokenUsage | null;
  costUsd: number | null;
  screenshots: number;
  finalSummary: string;
};

export type SessionStartEvent = {
  kind: "session_start";
  at: string;
  cwd: string;
  task: TaskRef;
  agent: AgentInfo;
};

export type PromptEvent = {
  kind: "prompt";
  at: string;
  text: string;
};

export type CommandEvent = {
  kind: "command";
  at: string;
  argv: string[];
  cwd: string;
  exitCode: number;
  durationMs: number;
  stdout: ArtifactRef;
  stderr: ArtifactRef;
};

export type TestEvent = {
  kind: "test";
  at: string;
  argv: string[];
  cwd: string;
  exitCode: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  output: ArtifactRef;
};

export type DiffEvent = {
  kind: "diff";
  at: string;
  baseCommit: string;
  headCommit: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  patch: ArtifactRef;
};

export type ScreenshotEvent = {
  kind: "screenshot";
  at: string;
  file: ArtifactRef;
  width: number;
  height: number;
  media: "image" | "video";
};

export type NoteEvent = {
  kind: "note";
  at: string;
  role: "agent" | "user";
  text: string;
};

export type TokenUsageEvent = {
  kind: "token_usage";
  at: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  costUsd: number | null;
};

export type WaitEvent = {
  kind: "wait";
  at: string;
  reason: string;
};

export type ResumeEvent = {
  kind: "resume";
  at: string;
};

export type SessionEndEvent = {
  kind: "session_end";
  at: string;
  status: "completed" | "failed" | "aborted";
  summary: string;
};

export type ReceiptEvent =
  | SessionStartEvent
  | PromptEvent
  | CommandEvent
  | TestEvent
  | DiffEvent
  | ScreenshotEvent
  | NoteEvent
  | TokenUsageEvent
  | WaitEvent
  | ResumeEvent
  | SessionEndEvent;

export type Receipt = {
  schemaVersion: 1;
  id: ReceiptId;
  createdAt: string;
  task: TaskRef;
  agent: AgentInfo;
  events: ReceiptEvent[];
  summary: ReceiptSummary;
  artifacts: ArtifactRef[];
  hash: Sha256;
};

export type ReceiptStatus = {
  id: ReceiptId;
  title: string;
  state: "running" | "waiting" | "done" | "failed" | "aborted";
  needsYou: boolean;
  updatedAt: string;
  cwd: string;
  tty?: string;
  repo?: string;
  summary?: string;
};

export type SessionFile = {
  id: ReceiptId;
  createdAt: string;
  cwd: string;
  title: string;
  tty?: string;
  task: TaskRef;
  agent: AgentInfo;
};

export type InitReceiptInput = {
  task: TaskRef;
  agent: AgentInfo;
  cwd: string;
  receiptRoot?: string;
  title?: string;
  tty?: string;
  now?: string;
};

export type CommandInput = {
  argv: string[];
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
};

export type TestInput = {
  argv: string[];
  cwd?: string;
  timeoutMs?: number;
  passed?: number;
  failed?: number;
  skipped?: number;
};

export type DiffInput = {
  baseCommit: string;
  cwd?: string;
};

export type ScreenshotInput = {
  path: string;
  media?: "image" | "video";
  width?: number;
  height?: number;
};

export type NoteInput = {
  role: "agent" | "user";
  text: string;
};

export type TokenUsageInput = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
  costUsd?: number | null;
};

export type FinishInput = {
  status: "completed" | "failed" | "aborted";
  summary: string;
  now?: string;
};

export type VerifyError = {
  code: string;
  message: string;
};

export type VerifyResult =
  | { ok: true; receipt: Receipt; receiptDir: string }
  | { ok: false; errors: VerifyError[]; receiptDir: string };

export type ReplayStep = {
  kind: "command" | "test";
  argv: string[];
  expectedExitCode: number;
  actualExitCode: number;
  exitCodeMatch: boolean;
  expectedOutputSha: Sha256;
  actualOutputSha: Sha256;
  outputMatch: boolean;
  durationMs: number;
};

export type ReplayResult = {
  ok: boolean;
  receiptId: ReceiptId;
  worktree: string;
  steps: ReplayStep[];
  error?: string;
};

export type T3Message = {
  role: "user" | "assistant" | "system";
  text: string;
  runId?: string;
  createdBy?: string;
  creationSource?: string;
  senderThreadId?: string | null;
};

export type T3Thread = {
  threadId: string;
  title?: string;
  status?: string;
  providerInstanceId?: string;
  model?: string;
  worktreePath?: string | null;
  branch?: string | null;
  pendingRequestCount?: number;
  itemCount?: number;
  latestRunId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  usage?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    reasoning?: number;
    costUsd?: number | null;
  };
};

export type T3ThreadShow = {
  thread: T3Thread;
  messages: T3Message[];
  error?: string | null;
};

export type T3ImportInput = {
  threadId?: string;
  inputPath?: string;
  outDir?: string;
  cwd?: string;
  now?: string;
};
