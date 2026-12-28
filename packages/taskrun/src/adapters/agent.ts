import { recordCommand, type AgentInfo } from "../../../receipt/src/index.ts";
import type { AgentAdapter, AgentRunInput, AgentRunResult } from "../types.ts";

export function normalizeHarness(harness: string): AgentInfo["harness"] {
  switch (harness) {
    case "capy":
      return "capy";
    case "codex":
      return "codex";
    case "opencode":
      return "opencode";
    case "t3":
    case "t3code":
      return "t3code";
    case "claude":
      return "claude";
    default:
      return "other";
  }
}

function modelSlug(model: string): string {
  const index = model.indexOf("/");
  return index === -1 ? model : model.slice(index + 1);
}

function providerFromModel(model: string): string {
  const index = model.indexOf("/");
  return index === -1 ? "codex" : model.slice(0, index);
}

async function runRecorded(
  input: AgentRunInput,
  argv: string[],
  env?: Record<string, string>,
): Promise<AgentRunResult> {
  const event = await recordCommand(input.receipt, {
    argv,
    cwd: input.cwd,
    timeoutMs: input.timeoutMs,
    env,
  });
  return {
    exitCode: event.exitCode,
    durationMs: event.durationMs,
    timedOut: event.exitCode === 124,
  };
}

class GenericAgentAdapter implements AgentAdapter {
  readonly harness = "generic";
  private readonly agentCmd: string | undefined;

  constructor(agentCmd: string | undefined) {
    this.agentCmd = agentCmd;
  }

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    const command = input.agentCmd ?? this.agentCmd;
    if (command === undefined || command.trim().length === 0) {
      throw new Error("generic harness needs --agent-cmd");
    }
    return runRecorded(input, ["sh", "-c", command], { TASKRUN_PROMPT: input.prompt });
  }
}

class CodexAgentAdapter implements AgentAdapter {
  readonly harness = "codex";

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    const binary = process.env.CODEX_BIN ?? "codex";
    return runRecorded(input, [
      binary,
      "exec",
      "--model",
      input.model,
      "--sandbox",
      "workspace-write",
      "--skip-git-repo-check",
      input.prompt,
    ]);
  }
}

class OpenCodeAgentAdapter implements AgentAdapter {
  readonly harness = "opencode";

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    return runRecorded(input, ["opencode", "run", "--standalone", "--model", input.model, input.prompt]);
  }
}

class T3AgentAdapter implements AgentAdapter {
  readonly harness = "t3code";
  private readonly provider: string | undefined;

  constructor(provider: string | undefined) {
    this.provider = provider;
  }

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    const provider = this.provider ?? providerFromModel(input.model);
    const model = modelSlug(input.model);
    return runRecorded(input, [
      "t3",
      "thread",
      "start",
      input.cwd,
      input.prompt,
      "--provider",
      provider,
      "--model",
      model,
      "--wait",
      "--json",
    ]);
  }
}

export function createAgentAdapter(
  harness: string,
  options: { agentCmd?: string; provider?: string } = {},
): AgentAdapter {
  switch (harness) {
    case "generic":
      return new GenericAgentAdapter(options.agentCmd);
    case "codex":
      return new CodexAgentAdapter();
    case "opencode":
      return new OpenCodeAgentAdapter();
    case "t3":
    case "t3code":
      return new T3AgentAdapter(options.provider);
    default:
      throw new Error(`Unknown harness: ${harness}`);
  }
}
