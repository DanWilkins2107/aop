import { beforeEach, describe, expect, it } from "vitest";
import { harness, STAGES_YAML, type Harness } from "../../../test-shared/harness.js";
import { graphsOf, holdersOf, listNodes, startableNodes } from "./nodes.js";

/** The sample process, with `implement` flagged. */
const FLAGGED = STAGES_YAML.replace("implement:   { turn: agent,", "implement:   { turn: agent, non_blocking: true,");

let h: Harness;
let blocker: string;
let held: string;

beforeEach(async () => {
  h = harness({ "stages.yaml": FLAGGED });
  blocker = (await h.create("dev")).id;
  held = (await h.create("dev")).id;
  await h.call("POST", `/api/nodes/${blocker}/edges`, { target_id: held, kind: "blocks" });
});

async function act(action: string, body?: unknown): Promise<void> {
  const res = await h.post(blocker, action, body);
  if (res.status !== 200) throw new Error(`${action} failed: ${JSON.stringify(res.body)}`);
}

/** Whether the blocker holds the other node, which every way of reading it must agree on. */
async function holds(): Promise<boolean> {
  const graphs = graphsOf(h.config());
  const holding = holdersOf(h.db, graphs, held).length > 0;
  const listed = listNodes(h.db, graphs, h.projectId).find((node) => node.id === held)!;
  expect((await h.node(held)).blocked_by).toEqual(holding ? [blocker] : []);
  expect(listed.blocked_by).toEqual(holding ? [blocker] : []);
  expect(startableNodes(h.db, graphs).some((node) => node.id === held)).toBe(!holding);
  return holding;
}

describe("a blocker on a non_blocking stage", () => {
  it("holds until it gets there, and again once it goes back", async () => {
    expect(await holds()).toBe(true);
    await act("move", { stage: "implement" });
    expect(await holds()).toBe(false);
    await act("move", { stage: "write_spec" });
    expect(await holds()).toBe(true);
  });

  it.each([
    ["ask", { question: "Which way?" }],
    ["fail", { reason: "Broke" }],
  ])("holds nothing after %s there, even once externally blocked", async (action, body) => {
    await act("move", { stage: "implement" });
    await act(action, body);
    expect(await holds()).toBe(false);
    await act("block", { reason: "Waiting on legal" });
    expect(await holds()).toBe(false);
  });

  it("holds nothing when externally blocked straight from there", async () => {
    await act("move", { stage: "implement" });
    await act("block", { reason: "Waiting on legal" });
    expect(await holds()).toBe(false);
  });

  it("still holds after a question asked on another stage, even once externally blocked", async () => {
    await act("ask", { question: "Which way?" });
    expect(await holds()).toBe(true);
    await act("block", { reason: "Waiting on legal" });
    expect(await holds()).toBe(true);
  });

  it("holds when the flag is false or left out", async () => {
    await act("move", { stage: "implement" });
    h.rewriteStages(FLAGGED.replace("non_blocking: true", "non_blocking: false"));
    expect(await holds()).toBe(true);
    h.rewriteStages(STAGES_YAML);
    expect(await holds()).toBe(true);
  });
});
