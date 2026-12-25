import type { CommandView, PastCommandRun } from "../../../src/shared/schedule/types.js";
import { formatDuration, formatStart, humanize } from "./format.js";

/** "Every 5 min, 30 s timeout" */
export const commandTiming = (command: CommandView) => `Every ${command.every_minutes} min, ${command.timeout_seconds} s timeout`;

export function lastRunText(run: CommandView["last_run"]): string {
  if (run === null) return "Not yet";
  const result = run.error !== null ? `Failed. ${run.error}` : (run.message ?? "Nothing to report");
  return `${formatStart(run.started_at)}: ${result}`;
}

/** "PR review, exit code 0, took 2s" */
export function pastRunFacts({ stage, exit_code, started_at, ended_at }: PastCommandRun): string {
  const exit = exit_code === null ? "no exit code" : `exit code ${exit_code}`;
  return `${humanize(stage)}, ${exit}, took ${formatDuration(Date.parse(ended_at) - Date.parse(started_at))}`;
}

/** What a past run did: "Failed. Not signed in", "Outcome: Changes. Conflicts with main", or just its message. */
export function pastRunResult({ outcome, message, error }: PastCommandRun): string {
  if (error !== null) return `Failed. ${error}`;
  const moved = outcome === null ? [] : [`Outcome: ${humanize(outcome)}`];
  return [...moved, ...(message === null ? [] : [message])].join(". ");
}

export function nextRunText({ state, next_run_at }: CommandView): string {
  if (state === "running") return "Running now";
  if (state === "paused") return "Paused while the node is claimed";
  return next_run_at === null ? "In a few seconds" : formatStart(next_run_at);
}

/** How the commands are doing, readable while their dropdown is closed: "2", "2, 1 failing", "1, paused". */
export function commandsStatus(commands: CommandView[]): string {
  if (commands.length === 0) return "none on this stage";
  const failing = commands.filter(({ last_run }) => last_run !== null && last_run.error !== null).length;
  const notes = [String(commands.length)];
  if (failing > 0) notes.push(`${failing} failing`);
  for (const state of ["paused", "running"] as const) {
    if (commands.some((command) => command.state === state)) notes.push(state);
  }
  return notes.join(", ");
}
