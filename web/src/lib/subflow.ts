// Where a node is inside its sub-workflow, from its branches: each step it's on, and a chip per branch there.

import type { BranchView } from "../../../src/shared/nodes/types.js";
import type { RunView } from "../../../src/shared/runs/types.js";

export type ChipState = "running" | "waiting" | "pass" | "fail" | "done";

export interface BranchChip {
  path: string;
  /** The branch's own name: the last part of its path. */
  name: string;
  state: ChipState;
  outcome: string | null;
  /** A flow's current stage. Null on a stage branch. */
  at: string | null;
}

/** One place the node is at once: the node's own stage, or a flow's, with the branches it runs. */
export interface SubflowStep {
  /** The flow's path, or "" for branches straight under the node's stage. */
  key: string;
  /** The stages from the node's own down to this one, such as `build`, `reviews`. */
  trail: string[];
  /** Set when this stage has a `max_loops`: which entry this is, of how many allowed. */
  round: { entered: number; max: number } | null;
  chips: BranchChip[];
}

/** The last part of a branch's path, which names its stage or type. */
export const branchName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function chipState(outcome: string | null, running: boolean): ChipState {
  if (outcome === null) return running ? "running" : "waiting";
  if (outcome === "pass") return "pass";
  if (outcome === "fail") return "fail";
  return "done";
}

function chipOf(branch: BranchView, branches: BranchView[]): BranchChip {
  // A flow is running while anything under it is.
  const running = branch.running || branches.some((b) => b.running && b.path.startsWith(`${branch.path}/`));
  return {
    path: branch.path,
    name: branchName(branch.path),
    state: chipState(branch.outcome, running),
    outcome: branch.outcome,
    at: branch.kind === "flow" ? branch.stage : null,
  };
}

function flowStep(flow: BranchView, branches: BranchView[]): SubflowStep {
  const loop = flow.loops.find((l) => l.stage === flow.stage && l.max !== null);
  return {
    key: flow.path,
    trail: [...flow.path.split("/"), flow.stage],
    round: loop ? { entered: loop.entered, max: loop.max as number } : null,
    chips: branches.filter((b) => b.parent === flow.path).map((b) => chipOf(b, branches)),
  };
}

/**
 * Each step the node is on, outermost first. A flow whose only child is another flow is left out:
 * the inner flow's step shows the whole trail. So is a finished flow, which shows as its chip.
 */
export function subflowSteps(nodeStage: string, branches: BranchView[]): SubflowStep[] {
  const steps: SubflowStep[] = [];
  // Under a `parallel:` stage, each branch path starts with the stage. Under a `subflow:` one, the flow is the stage.
  const top = branches.filter((b) => b.parent === null && b.path.includes("/"));
  if (top.length > 0) steps.push({ key: "", trail: [nodeStage], round: null, chips: top.map((b) => chipOf(b, branches)) });
  for (const flow of branches.filter((b) => b.kind === "flow" && b.outcome === null)) {
    const step = flowStep(flow, branches);
    const [only] = step.chips;
    if (step.chips.length === 1 && only?.at !== null) continue;
    steps.push(step);
  }
  return steps;
}

/** Each branch's latest run, from runs newest first. */
export function latestRunByBranch(runs: RunView[]): Map<string, string> {
  const latest = new Map<string, string>();
  for (const run of runs) if (run.branch !== null && !latest.has(run.branch)) latest.set(run.branch, run.id);
  return latest;
}
