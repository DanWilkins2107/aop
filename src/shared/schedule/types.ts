import type { HolderVia } from "../nodes/types.js";

/** A schedule as the node page sets it, in the server's time zone. `time` is `HH:MM`, 24-hour. `days` are 0 (Sunday) to 6 (Saturday), at least one. */
export interface Schedule {
  time: string;
  days: number[];
}

/** Why a scheduled node didn't fire for a slot, with what it names. */
export type ScheduleSkip =
  | { reason: HolderVia; holder_id: string }
  | { reason: "previous_unfinished"; previous_child_id: string }
  | { reason: "child_refused"; message: string };

/** A time of day and the days to fire on, or null for no schedule. */
export type ScheduleRequest = Schedule | null;

/** One of the commands AOP runs on a timer while a node is on its stage, for the node page. */
export interface CommandView {
  name: string;
  /** What it's for, if the process file says. */
  description: string | null;
  /** The shell command, as the process file has it. */
  run: string;
  every_minutes: number;
  timeout_seconds: number;
  /** `paused` while the node is claimed, which stops its commands. */
  state: "running" | "waiting" | "paused";
  /** Its latest finished run on this visit to the stage, since the server started. Null before one. */
  last_run: CommandRunView | null;
  /** Null while it's running or paused, or before its first run, which is due straight away. */
  next_run_at: string | null;
}

export interface CommandRunView {
  started_at: string;
  ended_at: string;
  /** Null if it was killed or couldn't start. `error` says why. */
  exit_code: number | null;
  /** What it said. Null if it said nothing. */
  message: string | null;
  /** Why it failed. Null if it didn't. */
  error: string | null;
}

/** A run that moved its node, posted on it or failed. Kept across restarts and stages. */
export interface PastCommandRun extends CommandRunView {
  id: string;
  command: string;
  /** The stage the node was on. */
  stage: string;
  /** The outcome it moved the node by. */
  outcome: string | null;
}

/** What the node page shows of a node's commands. */
export interface CommandsView {
  /** Those of the stage it's on. */
  commands: CommandView[];
  /** From every stage it's been on, newest first. */
  past_runs: PastCommandRun[];
}
