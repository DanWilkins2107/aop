import { describe, expect, it } from "vitest";
import type { BranchView } from "../../src/shared/nodes/types.js";
import type { RunView } from "../../src/shared/runs/types.js";
import { latestRunByBranch, subflowSteps } from "../../web/src/lib/subflow.js";

const branch = (path: string, extra: Partial<BranchView> = {}): BranchView => ({
  path,
  parent: path.includes("/") ? path.slice(0, path.indexOf("/")) : null,
  kind: "stage",
  type: null,
  stage: path.slice(path.lastIndexOf("/") + 1),
  outcome: null,
  running: false,
  loops: [],
  ...extra,
});

const flow = (path: string, stage: string, loops: BranchView["loops"] = []): BranchView =>
  branch(path, { kind: "flow", type: "build_and_review", stage, parent: null, loops });

describe("subflowSteps", () => {
  it("shows a flow's stage, a chip per parallel branch and its round", () => {
    const steps = subflowSteps("build", [
      flow("build", "reviews", [
        { stage: "implement", entered: 2, max: null },
        { stage: "reviews", entered: 2, max: 3 },
      ]),
      branch("build/reviews/review_tests", { parent: "build", outcome: "pass" }),
      branch("build/reviews/review_style", { parent: "build", running: true }),
      branch("build/reviews/review_docs", { parent: "build", outcome: "fail" }),
    ]);
    expect(steps).toEqual([
      {
        key: "build",
        trail: ["build", "reviews"],
        round: { entered: 2, max: 3 },
        chips: [
          { path: "build/reviews/review_tests", name: "review_tests", state: "pass", outcome: "pass", at: null },
          { path: "build/reviews/review_style", name: "review_style", state: "running", outcome: null, at: null },
          { path: "build/reviews/review_docs", name: "review_docs", state: "fail", outcome: "fail", at: null },
        ],
      },
    ]);
  });

  it("has no round on a stage without max_loops", () => {
    const [step] = subflowSteps("build", [flow("build", "implement", [{ stage: "implement", entered: 1, max: null }]), branch("build/implement", { parent: "build", running: true })]);
    expect(step?.round).toBeNull();
    expect(step?.chips.map((c) => c.state)).toEqual(["running"]);
  });

  it("puts a parallel stage's branches under the node's own stage", () => {
    const steps = subflowSteps("checks", [branch("checks/review_tests", { parent: null }), branch("checks/quick_fix", { parent: null, kind: "flow", stage: "implement", type: "quick_fix" }), branch("checks/quick_fix/implement", { parent: "checks/quick_fix", running: true })]);
    expect(steps.map((s) => s.trail)).toEqual([["checks"], ["checks", "quick_fix", "implement"]]);
    expect(steps[0]?.chips).toEqual([
      { path: "checks/review_tests", name: "review_tests", state: "waiting", outcome: null, at: null },
      // A flow runs while anything under it does.
      { path: "checks/quick_fix", name: "quick_fix", state: "running", outcome: null, at: "implement" },
    ]);
  });

  it("leaves out a flow whose only child is another flow, and finished flows", () => {
    const steps = subflowSteps("outer", [
      flow("outer", "inner"),
      branch("outer/inner", { parent: "outer", kind: "flow", stage: "implement", type: "x" }),
      branch("outer/inner/implement", { parent: "outer/inner" }),
    ]);
    expect(steps.map((s) => s.key)).toEqual(["outer/inner"]);
    const done = subflowSteps("checks", [branch("checks/quick_fix", { parent: null, kind: "flow", stage: "implement", outcome: "done" })]);
    expect(done.map((s) => s.key)).toEqual([""]);
    expect(done[0]?.chips[0]?.state).toBe("done");
  });
});

describe("latestRunByBranch", () => {
  it("takes each branch's newest run", () => {
    const run = (id: string, branchPath: string | null) => ({ id, branch: branchPath }) as RunView;
    const latest = latestRunByBranch([run("r3", "b/x"), run("r2", null), run("r1", "b/x"), run("r0", "b/y")]);
    expect([...latest]).toEqual([
      ["b/x", "r3"],
      ["b/y", "r0"],
    ]);
  });
});
