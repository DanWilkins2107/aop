// The agent tool's session behind a run: the command that starts or resumes it, and what its output says about it.

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Db } from "../db/db.js";
import { CodexUsage } from "./codexOutput.js";
import type { EventReader } from "./agentEvents.js";
import { headlessCommand, type OutputFormat, resumeArgs } from "./agentOutput.js";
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
  const resume = session === null ? null : resumeArgs(tool, session);
  return resume === null ? { command, format, resumes: null } : { command: `${command} ${resume}`, format, resumes: session };
}

/**
 * Records the session and the token usage as the agent tool reports them, so a running run shows
 * them too. It doesn't notify the change feed: the node page polls a running run, and the run's end
 * notifies anyway.
 */
export function followSession(db: Db, runId: string, child: ChildProcessWithoutNullStreams, output: EventReader | null): void {
  if (!output) return;
  const save = () => {
    try {
      if (!db.open) return;
      recordUsage(db, runId, output.usage);
      if (output.sessionId !== null) recordSession(db, runId, output.sessionId);
    } catch (error) {
      console.error(error);
    }
  };
  if (output instanceof CodexUsage) {
    const refresh = () => {
      if (output.refresh()) save();
    };
    const timer = setInterval(refresh, 2000).unref();
    child.once("exit", refresh);
    child.once("close", () => {
      clearInterval(timer);
      refresh();
    });
  }
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    if (output.write(chunk)) save();
  });
  child.stdout.once("end", () => {
    if (output.end()) save();
  });
}
