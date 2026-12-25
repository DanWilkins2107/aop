import { expect, it } from "vitest";
import type { CommandView } from "../../src/shared/schedule/types.js";
import { commandsStatus, lastRunText, nextRunText } from "../../web/src/lib/commandText.js";

const command = (extra: Partial<CommandView> = {}): CommandView => ({
  name: "check",
  run: "x",
  every_minutes: 5,
  timeout_seconds: 30,
  state: "waiting",
  last_run: null,
  next_run_at: null,
  ...extra,
});
const run = { started_at: "2026-01-02T10:00:00.000Z", ended_at: "2026-01-02T10:00:01.000Z", message: null, error: null };
const failed = { ...run, error: "Oops" };

it("counts the commands, and says what needs a look", () => {
  expect(commandsStatus([command(), command({ last_run: run })])).toBe("2");
  expect(commandsStatus([command({ last_run: failed }), command({ state: "running" })])).toBe("2, 1 failing, running");
  expect(commandsStatus([command({ state: "paused" })])).toBe("1, paused");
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
