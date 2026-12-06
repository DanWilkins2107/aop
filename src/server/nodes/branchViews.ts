// A node's sub-workflow state as the node page shows it: each branch, where it is, and its rounds.

import type { Db } from "../db/db.js";
import { listBranches } from "./branches.js";
import { getNodeRow, graphFor, type Graphs } from "./nodeCore.js";

/** One branch of a node's sub-workflow or parallel stage, for the node page. */
export interface BranchView {
  /** Such as `build/reviews/review_tests`. */
  path: string;
  /** The flow it sits under. Null for a branch of the node's own stage. */
  parent: string | null;
  /** `flow` runs a sub-workflow type; `stage` is one agent stage, which a run works. */
  kind: "flow" | "stage";
  /** The type a flow runs. Null on a stage. */
  type: string | null;
  /** A flow's current stage, or a stage branch's own. */
  stage: string;
  /** How it finished, such as `pass` or `fail`. Null while unfinished. */
  outcome: string | null;
  /** Whether a run is working it now. */
  running: boolean;
  /** A flow's rounds: how many times it has entered each stage, and that stage's `max_loops`, if any. */
  loops: { stage: string; entered: number; max: number | null }[];
}

/** The node's branches, parents before children. Empty unless the node is at a stage that runs them. */
export function listBranchViews(db: Db, graphs: Graphs, nodeId: string): BranchView[] {
  const node = getNodeRow(db, nodeId);
  const graph = graphFor(graphs, node);
  const rows = listBranches(db, node.id);
  const paths = new Map(rows.map((row) => [row.id, row.path]));
  const running = new Set(
    (db.prepare("SELECT branch_id FROM runs WHERE node_id = ? AND status = 'running' AND branch_id IS NOT NULL").all(node.id) as {
      branch_id: string;
    }[]).map((run) => run.branch_id),
  );
  return rows.map((row) => {
    const maxLoops = row.type === null ? undefined : graph.types.get(row.type)?.maxLoops;
    const loops = Object.entries(JSON.parse(row.loops) as Record<string, number>).map(([stage, entered]) => ({
      stage,
      entered,
      max: maxLoops?.get(stage) ?? null,
    }));
    return {
      path: row.path,
      parent: row.parent_id === null ? null : (paths.get(row.parent_id) ?? null),
      kind: row.kind,
      type: row.type,
      stage: row.stage,
      outcome: row.outcome,
      running: running.has(row.id),
      loops,
    };
  });
}
