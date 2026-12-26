import { recordTest, type ReceiptSession } from "../../receipt/src/index.ts";
import type { GradeResult, Task } from "./types.ts";

export async function gradeTask(task: Task, worktree: string, receipt: ReceiptSession): Promise<GradeResult> {
  const timeoutMs = task.timeoutSeconds * 1000;
  const event = await recordTest(receipt, { argv: task.pass.argv, cwd: worktree, timeoutMs });

  if (task.pass.kind === "command") {
    const passed = event.exitCode === task.pass.expectedExitCode;
    return {
      passed,
      exitCode: event.exitCode,
      output: event.output,
      reason: passed
        ? `exit ${event.exitCode} matched expected ${task.pass.expectedExitCode}`
        : `expected exit ${task.pass.expectedExitCode}, got ${event.exitCode}`,
    };
  }

  const minPassed = task.pass.minPassed;
  const passed = event.exitCode === 0 && (minPassed === undefined || event.passed >= minPassed);
  let reason: string;
  if (event.exitCode !== 0) {
    reason = `test command exited ${event.exitCode}`;
  } else if (minPassed !== undefined && event.passed < minPassed) {
    reason = `expected at least ${minPassed} passed, got ${event.passed}`;
  } else {
    reason = `${event.passed} passed, ${event.failed} failed`;
  }
  return { passed, exitCode: event.exitCode, output: event.output, reason };
}
