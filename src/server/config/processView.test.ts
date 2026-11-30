import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProcessView } from "../../shared/stages/types.js";
import { aopHome } from "../shared/paths.js";
import { harness, type Harness, writeFiles } from "../../../test-shared/harness.js";

let h: Harness;
beforeEach(() => {
  h = harness();
});
afterEach(() => h.close());

const processView = async () => {
  const res = await h.call<ProcessView>("GET", "/api/process");
  expect(res.status).toBe(200);
  return res.body;
};

describe("GET /api/process", () => {
  it("describes every type and where stages.yaml is", async () => {
    const view = await processView();
    expect(view.problems).toEqual([]);
    expect(view.stages_path).toMatch(/stages\.yaml$/);
    expect(view.process?.start).toBe("triage");
    expect(view.process?.types.map((t) => t.name)).toEqual(["triage", "dev", "hotfix", "nightly"]);
    expect(view.process?.types.find((t) => t.name === "nightly")?.stages).toEqual([
      { name: "scheduled", next: [{ outcome: "fire", target: "triage" }] },
    ]);
  });

  it("keeps showing the process it started with when stages.yaml goes bad", async () => {
    writeFiles(aopHome(), { "stages.yaml": "start: [unclosed\n" });
    const view = await processView();
    expect(view.problems).toEqual([]);
    expect(view.process?.start).toBe("triage");
  });
});
