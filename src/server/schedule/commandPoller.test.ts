import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EventView } from "../../shared/events/types.js";
import type { MessageRow } from "../../shared/nodes/types.js";
import { harness, type Harness, STAGES_YAML } from "../../../test-shared/harness.js";
import { ChangeFeed } from "../db/changes.js";
import type { CommandsView } from "../../shared/schedule/types.js";
import { createApp } from "../http/api.js";
import { deleteProject } from "../projects/projects.js";
import { CommandPoller } from "./commandPoller.js";
import { CommandExitError, type runCommand } from "./runCommand.js";

const PR_REVIEW = `pr_review:   { turn: human, color: "#9775fa"`;
const WITH_COMMAND = STAGES_YAML.replace(PR_REVIEW, `${PR_REVIEW}, commands: { merge_conflicts: { run: check, timeout_seconds: 30 } }`);
const CONFLICT = JSON.stringify({ outcome: "changes", message: "Conflicts with main" });

let h: Harness;
let poller: CommandPoller;
const run = vi.fn<typeof runCommand>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  run.mockReset().mockResolvedValue("");
  h = harness({ "stages.yaml": WITH_COMMAND });
  poller = new CommandPoller(h.db, { config: h.config(), changes: new ChangeFeed(), run });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const inReview = () => h.create("dev", { stage: "pr_review" });
const messagesOn = async (id: string) => (await h.call<MessageRow[]>("GET", `/api/nodes/${id}/messages`)).body;

/** Five minutes later, when every command is due again. */
async function nextTick() {
  vi.setSystemTime(Date.now() + 5 * 60_000);
  await poller.tick();
}

it("moves the node by the outcome and posts the message, both as the command", async () => {
  const node = await inReview();
  run.mockResolvedValue(CONFLICT);
  await poller.tick();

  expect((await h.node(node.id)).stage).toBe("implement");
  expect(await messagesOn(node.id)).toMatchObject([{ author: "system", command: "merge_conflicts", stage: "pr_review", body: "Conflicts with main" }]);
  const events = (await h.call<EventView[]>("GET", `/api/nodes/${node.id}/events`)).body;
  expect(events.slice(-2)).toMatchObject([
    { kind: "message_added", actor: "system", data: { command: "merge_conflicts" } },
    { kind: "stage_changed", actor: "system", data: { via: "next", outcome: "changes", command: "merge_conflicts" } },
  ]);
});

it("gives the command the node, its links, its outcomes and its project", async () => {
  const node = await inReview();
  await h.post(node.id, "links", { kind: "pr", url: "https://example.com/pr/1" });
  await poller.tick();
  expect(run.mock.calls[0]![1]).toMatchObject({
    id: node.id,
    stage: "pr_review",
    outcomes: ["merged", "changes"],
    links: [{ kind: "pr", url: "https://example.com/pr/1" }],
    project: { id: h.projectId },
  });
});

it("runs again only once its interval has passed, or when the node comes back to the stage", async () => {
  const node = await inReview();
  await poller.tick();
  await poller.tick();
  expect(run).toHaveBeenCalledTimes(1);
  await nextTick();
  expect(run).toHaveBeenCalledTimes(2);

  await h.post(node.id, "move", { stage: "implement" });
  await h.post(node.id, "move", { stage: "pr_review" });
  await poller.tick();
  expect(run).toHaveBeenCalledTimes(3);
});

it("leaves nodes that are claimed, on other stages or under an invalidated parent", async () => {
  const claimed = await inReview();
  await h.post(claimed.id, "claim");
  await h.create("dev");
  const parent = await h.create("dev");
  await h.create("dev", { stage: "pr_review", parent_id: parent.id });
  await h.post(parent.id, "invalidate", { reason: "Wrong" });
  await poller.tick();
  expect(run).not.toHaveBeenCalled();
});

it.each(["claim", "move"])("drops the answer if a human's %s came while the command ran", async (action) => {
  const node = await inReview();
  run.mockImplementation(async () => {
    await h.post(node.id, action, action === "move" ? { stage: "spec_review" } : {});
    return CONFLICT;
  });
  await poller.tick();
  expect((await h.node(node.id)).stage).toBe(action === "move" ? "spec_review" : "pr_review");
  expect(await messagesOn(node.id)).toEqual([]);
});

it("posts a message without an outcome once, until it changes", async () => {
  const node = await inReview();
  run.mockResolvedValue(JSON.stringify({ message: "CI is slow" }));
  await poller.tick();
  await nextTick();
  run.mockResolvedValue(JSON.stringify({ message: "CI passed" }));
  await nextTick();
  expect((await messagesOn(node.id)).map((message) => message.body)).toEqual(["CI is slow", "CI passed"]);
});

it.each([
  ["prints something else", "oops", "It must print nothing, or JSON"],
  ["gives an outcome the stage doesn't have", JSON.stringify({ outcome: "nope", message: "Hi" }), `Outcome "nope" isn't available`],
])("stays put and tells the node on the third failure in a row when a command %s", async (_what, stdout, reason) => {
  const node = await inReview();
  run.mockResolvedValue(stdout);
  await poller.tick();
  await nextTick();
  expect(await messagesOn(node.id)).toEqual([]);
  await nextTick();
  await nextTick();
  const messages = await messagesOn(node.id);
  expect(messages).toHaveLength(1);
  expect(messages[0]!.body).toContain(reason);
  expect((await h.node(node.id)).stage).toBe("pr_review");
});

it("starts counting failures again after a success", async () => {
  const node = await inReview();
  for (const stdout of ["oops", "oops", "", "oops", "oops"]) {
    run.mockResolvedValue(stdout);
    await nextTick();
  }
  expect(await messagesOn(node.id)).toEqual([]);
});

it("runs at most four at once, and the rest on a later look", async () => {
  for (let i = 0; i < 6; i++) await inReview();
  await poller.tick();
  expect(run).toHaveBeenCalledTimes(4);
  await poller.tick();
  expect(run).toHaveBeenCalledTimes(6);
});

it("shows each command, its last run and its next, and pauses while the node is claimed", async () => {
  const node = await inReview();
  const app = createApp(h.db, { config: h.config(), commandPoller: poller });
  const view = async () => {
    const res = await app.request(`/api/nodes/${node.id}/commands`, { headers: { host: "localhost:4317" } });
    return ((await res.json()) as CommandsView).commands[0]!;
  };
  expect(await view()).toEqual({
    name: "merge_conflicts",
    description: null,
    run: "check",
    every_minutes: 5,
    timeout_seconds: 30,
    state: "waiting",
    last_run: null,
    next_run_at: null,
  });

  let during: string | undefined;
  run.mockImplementation(async () => {
    // It counts as running once the tick that started it has carried on.
    await Promise.resolve();
    during = (await view()).state;
    return "oops";
  });
  const startedAt = Date.now();
  await poller.tick();
  expect(during).toBe("running");
  const failed = await view();
  expect(failed).toMatchObject({ state: "waiting", last_run: { exit_code: 0, message: null, error: expect.stringContaining("It must print nothing") } });
  expect(Date.parse(failed.next_run_at!)).toBeGreaterThanOrEqual(startedAt + 5 * 60_000);

  run.mockResolvedValue(JSON.stringify({ message: "CI is slow" }));
  await nextTick();
  expect((await view()).last_run).toMatchObject({ message: "CI is slow", error: null });

  await h.post(node.id, "claim");
  expect(await view()).toMatchObject({ state: "paused", next_run_at: null });
});

it("keeps the runs that changed the node or failed, after it has moved on", async () => {
  const node = await inReview();
  const slow = JSON.stringify({ message: "CI is slow" });
  // The second "CI is slow" isn't posted, so it changes nothing.
  for (const stdout of ["", slow, slow, "oops"]) {
    run.mockResolvedValue(stdout);
    await nextTick();
  }
  run.mockRejectedValue(new CommandExitError(3, "Not signed in"));
  await nextTick();
  run.mockRejectedValue(new Error("It was still running after 30 seconds"));
  await nextTick();
  run.mockResolvedValue(CONFLICT);
  await nextTick();

  const { commands, past_runs } = poller.view(node.id);
  expect(commands).toEqual([]);
  const none = { outcome: null, message: null };
  expect(past_runs).toMatchObject([
    { command: "merge_conflicts", stage: "pr_review", exit_code: 0, outcome: "changes", message: "Conflicts with main", error: null },
    { ...none, exit_code: null, error: "It was still running after 30 seconds" },
    { ...none, exit_code: 3, error: "It exited with 3: Not signed in" },
    { ...none, exit_code: 0, error: expect.stringContaining("It printed: oops") },
    { exit_code: 0, outcome: null, message: "CI is slow", error: null },
  ]);
});

it("keeps a command's latest 50 runs on a node", async () => {
  const node = await inReview();
  for (let i = 1; i <= 52; i++) {
    run.mockRejectedValue(new Error(`Failure ${i}`));
    await nextTick();
  }
  const errors = poller.view(node.id).past_runs.map(({ error }) => error);
  expect(errors).toHaveLength(50);
  expect([errors[0], errors.at(-1)]).toEqual(["Failure 52", "Failure 3"]);
});

it("deletes the runs with their project", async () => {
  await inReview();
  run.mockResolvedValue("oops");
  await poller.tick();
  deleteProject(h.db, h.projectId);
  expect(h.db.prepare("SELECT count(*) AS n FROM command_runs").get()).toEqual({ n: 0 });
});

it("shows no commands on a stage without any", async () => {
  expect(poller.view((await h.create("dev")).id)).toEqual({ commands: [], past_runs: [] });
});

it("stops the commands still running, and ignores them", async () => {
  const node = await inReview();
  run.mockImplementation(
    (_command, _input, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("It was stopped")))),
  );
  poller.start();
  await poller.stop();
  expect(run).toHaveBeenCalledTimes(1);
  expect(await messagesOn(node.id)).toEqual([]);
});
