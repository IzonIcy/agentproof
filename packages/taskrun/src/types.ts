import type {
  AgentInfo,
  ArtifactRef,
  ReceiptId,
  ReceiptSession,
  Sha256,
  TokenUsage,
} from "../../receipt/src/index.ts";

export type PassCondition =
  | { kind: "command"; argv: string[]; expectedExitCode: number }
  | { kind: "test"; argv: string[]; minPassed?: number };

export type Task = {
  id: string;
  title: string;
  repo: string;
  baseCommit: string;
  prompt: string;
  pass: PassCondition;
  timeoutSeconds: number;
  setup?: string[];
  tags?: string[];
};

export type GradeResult = {
  passed: boolean;
  exitCode: number;
  output: ArtifactRef;
  reason: string;
};

export type RunManifest = {
  taskHash: string;
  baseCommit: string;
  model: string;
  harness: string;
  harnessVersion: string | null;
  os: string;
  node: string;
  createdAt: string;
};

export type TaskRun = {
  id: string;
  taskId: string;
  startedAt: string;
  finishedAt: string;
  agent: AgentInfo;
  result: "pass" | "fail" | "error" | "timeout";
  receiptId: ReceiptId;
  receiptPath: string;
  receiptHash: Sha256;
  durationMs: number;
  tokens: TokenUsage | null;
  costUsd: number | null;
  grade: GradeResult;
  manifest?: RunManifest;
};

export type ReportRow = {
  taskId: string;
  model: string;
  harness: string;
  runs: number;
  passRate: number;
  medianDurationMs: number;
  medianTokens: number | null;
  medianCostUsd: number | null;
  receipts: string[];
};

export type Report = {
  generatedAt: string;
  runs: TaskRun[];
  rows: ReportRow[];
};

export type RunTaskInput = {
  taskPath: string;
  harness: string;
  model: string;
  agentCmd?: string;
  provider?: string;
  resultsDir?: string;
  keep?: boolean;
  timeoutSeconds?: number;
  now?: string;
};

export type AgentRunInput = {
  prompt: string;
  cwd: string;
  model: string;
  harness: string;
  timeoutMs: number;
  receipt: ReceiptSession;
  agentCmd?: string;
};

export type AgentRunResult = {
  exitCode: number;
  durationMs: number;
  timedOut: boolean;
};

export type AgentAdapter = {
  readonly harness: string;
  run(input: AgentRunInput): Promise<AgentRunResult>;
};

export type ComparisonRow = {
  taskId: string;
  model: string;
  harness: string;
  baselineRuns: number;
  candidateRuns: number;
  baselinePassRate: number;
  candidatePassRate: number;
  passRateDelta: number;
  baselineMedianDurationMs: number;
  candidateMedianDurationMs: number;
  durationDeltaMs: number;
  baselineMedianTokens: number | null;
  candidateMedianTokens: number | null;
  tokensDelta: number | null;
  baselineMedianCostUsd: number | null;
  candidateMedianCostUsd: number | null;
  costDeltaUsd: number | null;
};

export type Comparison = {
  generatedAt: string;
  rows: ComparisonRow[];
};
