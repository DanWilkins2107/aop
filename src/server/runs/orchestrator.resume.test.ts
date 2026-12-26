import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { directives, until, world, type World } from "../../../test-shared/agents.js";

const TIMEOUT = { timeout: 120_000 };

/** What the run's agent recorded of how it was started. */
function started(w: World, file: string, runId: string): Promise<{ stdin: string; argv: string[] }> {
  return until(`run ${runId} to record its start`, () => {
    try {
      const record = JSON.parse(readFileSync(file, "utf8")) as { stdin: string; argv: string[]; env: Record<string, string> };
      return record.env["AOP_RUN_ID"] === runId ? record : null;
    } catch {
      return null;
    }
  });
}

/** A node whose first agent has a session and is running. */
async function running(w: World, ...extra: string[]) {
  const file = w.file("start.json");
  const node = await w.create(directives(...extra, `record ${file}`, "hang"));
  const run = await w.runStarted(node.id);
  expect((await started(w, file, run.id)).argv).not.toContain("--resume");
  const session = await until("the session to be recorded", () => w.runs(node.id)[0]?.session_id);
  return { node, file, session };
}

describe("an agent a restart stopped", () => {
  it("carries on its session, told its new run ID", TIMEOUT, async () => {
    const w = await world({ claude: true });
    const { node, file, session } = await running(w);

    await w.restartOrchestrator();
    const run = await w.runStarted(node.id, 2);
    const { argv, stdin } = await started(w, file, run.id);
    expect(argv.slice(-2)).toEqual(["--resume", session]);
    expect(stdin).toContain("Carry on from where you left off");
    expect(stdin).toContain(`Run: ${run.id}`);
    expect(w.node(node.id)).toMatchObject({ stage: "implement", claimed_by: "agent" });
  });

  it("starts again without its session when that has gone", TIMEOUT, async () => {
    const w = await world({ claude: true });
    const { node, file } = await running(w, "lose-session");

    await w.restartOrchestrator();
    const run = await w.runStarted(node.id, 3);
    const { argv, stdin } = await started(w, file, run.id);
    expect(argv).not.toContain("--resume");
    expect(stdin).not.toContain("Carry on from where you left off");
    expect(w.runs(node.id).map(({ end_reason }) => end_reason)).toEqual(["shutdown", "failed", null]);
    expect(w.node(node.id).stage).toBe("implement");
  });

  it("starts again without its session when its node has changed stage since", TIMEOUT, async () => {
    const w = await world({ claude: true });
    const { node, file } = await running(w);

    await w.orchestrator.shutdown();
    expect((await w.call("POST", `/nodes/${node.id}/block`, { reason: "Waiting" })).status).toBe(200);
    expect((await w.call("POST", `/nodes/${node.id}/unblock`, {})).status).toBe(200);
    await w.restartOrchestrator();
    const run = await w.runStarted(node.id, 2);
    expect((await started(w, file, run.id)).argv).not.toContain("--resume");
  });
});
