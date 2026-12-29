// The agent tool's session behind a run: the command that starts or resumes it, and what its output says about it.

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Db } from "../db/db.js";
import { headlessCommand, type OutputFormat, resumeFlag, StreamJsonUsage } from "./agentOutput.js";
import { recordSession, recordUsage, resumableRun } from "./runs.js";

export interface AgentCommand {
  command: string;
  format: OutputFormat;
  /** The earlier session the command carries on, or null for a new one. */
  resumes: string | null;
}

/** What to run for the next agent on a node, or on one of its branches. Call it before opening the run. */
export function agentCommand(db: Db, sessionCommand: string, nodeId: string, branchId: string | null): AgentCommand {
  const { command, tool, format } = headlessCommand(sessionCommand);
  const session = resumableRun(db, nodeId, branchId)?.session ?? null;
  const flag = session === null ? null : resumeFlag(tool, session);
  return flag === null ? { command, format, resumes: null } : { command: `${command} ${flag}`, format, resumes: session };
}

/**
 * Records the session and the context consumed as Claude Code reports them, so a running run shows its
 * context too. It doesn't notify the change feed: the node page polls a running run, and the run's end
 * notifies anyway.
 */
export function followSession(db: Db, runId: string, child: ChildProcessWithoutNullStreams): void {
  const output = new StreamJsonUsage();
  const save = () => {
    try {
      if (!db.open) return;
      recordUsage(db, runId, output.usage);
      if (output.sessionId !== null) recordSession(db, runId, output.sessionId);
    } catch (error) {
      console.error(error);
    }
  };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    if (output.write(chunk)) save();
  });
  child.stdout.once("end", () => {
    if (output.end()) save();
  });
}
