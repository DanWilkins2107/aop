import { expect, it } from "vitest";
import type { CommandView, PastCommandRun } from "../../src/shared/schedule/types.js";
import { commandsStatus, lastRunText, nextRunText, pastRunFacts, pastRunResult } from "../../web/src/lib/commandText.js";

const command = (extra: Partial<CommandView> = {}): CommandView => ({
  name: "check",
  description: null,
  run: "x",
  every_minutes: 5,
  timeout_seconds: 30,
  state: "waiting",
  last_run: null,
  next_run_at: null,
  ...extra,
});
const run = { started_at: "2026-01-02T10:00:00.000Z", ended_at: "2026-01-02T10:00:01.000Z", exit_code: 0, message: null, error: null };
const failed = { ...run, error: "Oops" };

it("counts the commands, and says what needs a look", () => {
  expect(commandsStatus([command(), command({ last_run: run })])).toBe("2");
  expect(commandsStatus([command({ last_run: failed }), command({ state: "running" })])).toBe("2, 1 failing, running");
  expect(commandsStatus([command({ state: "paused" })])).toBe("1, paused");
  expect(commandsStatus([])).toBe("none on this stage");
});

it("says how the last run went", () => {
  expect(lastRunText(null)).toBe("Not yet");
  expect(lastRunText(run)).toContain(": Nothing to report");
  expect(lastRunText({ ...run, message: "CI is slow" })).toContain(": CI is slow");
  expect(lastRunText(failed)).toContain(": Failed. Oops");
});

it("says when the next run is", () => {
  expect(nextRunText(command())).toBe("In a few seconds");
  expect(nextRunText(command({ state: "running" }))).toBe("Running now");
  expect(nextRunText(command({ state: "paused" }))).toBe("Paused while the node is claimed");
});

it("says what a past run did", () => {
  const past = (extra: Partial<PastCommandRun>): PastCommandRun => ({ ...run, id: "r", command: "check", stage: "pr_review", outcome: null, ...extra });
  expect(pastRunFacts(past({}))).toBe("PR review, exit code 0, took 1s");
  expect(pastRunFacts(past({ exit_code: null }))).toContain("no exit code");
  expect(pastRunResult(past({ outcome: "changes", message: "Conflicts" }))).toBe("Outcome: Changes. Conflicts");
  expect(pastRunResult(past({ outcome: "changes" }))).toBe("Outcome: Changes");
  expect(pastRunResult(past({ message: "CI is slow" }))).toBe("CI is slow");
  expect(pastRunResult(past({ error: "Oops" }))).toBe("Failed. Oops");
});
