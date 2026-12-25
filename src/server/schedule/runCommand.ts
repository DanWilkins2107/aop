// Runs one stage command to its end: JSON in on stdin, its stdout back.

import { spawn } from "node:child_process";
import { noCwdLookupEnv } from "../../shared/os/noCwdLookupEnv.js";
import { killTree } from "../os/osProcesses.js";
import type { StageCommand } from "../stages/stageCommands.js";

/** Far more than an outcome and a message need, so a runaway command can't fill the server's memory. */
const MAX_OUTPUT = 1_000_000;

/** How much of a failing command's stderr its error quotes. */
const STDERR_TAIL = 500;

/** A command that ran, but exited with anything but 0. `exitCode` is null if a signal ended it. */
export class CommandExitError extends Error {
  readonly exitCode: number | null;

  constructor(exitCode: number | null, stderr: string) {
    super(`It exited with ${exitCode ?? "a signal"}${stderr === "" ? "" : `: ${stderr}`}`);
    this.exitCode = exitCode;
  }
}

/**
 * Its stdout. Rejects if it can't start, exits with anything but 0, or is killed: for printing too
 * much, at its timeout, or when `signal` aborts.
 */
export function runCommand(command: StageCommand, input: unknown, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    // The command is the user's own string, so it may need a shell. Nothing from a node goes in it, only on stdin.
    const child = spawn(command.run, {
      shell: true,
      cwd: command.cwd,
      env: { ...process.env, ...noCwdLookupEnv },
      stdio: "pipe",
      windowsHide: true,
      // Its own process group, which is how `killTree` finds its children.
      detached: process.platform !== "win32",
    });
    let stdout = "";
    let stderr = "";
    let killing = false;

    const cleanUp = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    };
    const kill = async (why: string) => {
      if (killing) return;
      killing = true;
      cleanUp();
      if (child.pid !== undefined) await killTree(child.pid);
      // Something it started may have escaped with the pipes, which would keep them open.
      child.stdout.destroy();
      child.stderr.destroy();
      reject(new Error(why));
    };
    const stop = () => void kill("It was stopped");
    const timer = setTimeout(() => void kill(`It was still running after ${command.timeoutMs / 1000} seconds`), command.timeoutMs);
    signal.addEventListener("abort", stop);
    if (signal.aborted) stop();

    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (stdout.length + chunk.length > MAX_OUTPUT) void kill("It printed too much");
      else stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL);
    });
    child.on("error", (error) => {
      cleanUp();
      if (!killing) reject(error);
    });
    child.on("close", (code) => {
      cleanUp();
      if (killing) return;
      if (code === 0) resolve(stdout);
      else reject(new CommandExitError(code, stderr.trim()));
    });
    // A command needn't read its input, and one that has exited can't.
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(input));
  });
}
