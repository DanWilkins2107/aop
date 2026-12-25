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
  /** What it said. Null if it said nothing. */
  message: string | null;
  /** Why it failed. Null if it didn't. */
  error: string | null;
}
