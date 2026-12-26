export type ProcessResult = {
  exitCode: number;
  stdout: Uint8Array;
  stderr: Uint8Array;
  durationMs: number;
  timedOut: boolean;
};

export async function runProcess(
  argv: string[],
  options: { cwd: string; timeoutMs?: number; env?: Record<string, string> },
): Promise<ProcessResult> {
  const start = performance.now();
  const proc = Bun.spawn(argv, {
    cwd: options.cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...options.env },
  });

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, options.timeoutMs);
  }

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).arrayBuffer(),
    proc.exited,
  ]);
  if (timer !== undefined) {
    clearTimeout(timer);
  }

  return {
    exitCode: timedOut ? 124 : exitCode,
    stdout: new Uint8Array(stdout),
    stderr: new Uint8Array(stderr),
    durationMs: Math.round(performance.now() - start),
    timedOut,
  };
}
