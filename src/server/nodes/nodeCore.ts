// What the other node modules share: reading a node row, the graphs a node follows, and the rules
// read straight off them (whether a stage is live, whose turn it is, which outcomes are offered).

import type { AopConfig } from "../config/config.js";
import type { Db } from "../db/db.js";
import { notFound } from "../shared/errors.js";
import type { NodeRow, Turn } from "../../shared/nodes/types.js";
import { isBuiltIn } from "../../shared/stages/isBuiltIn.js";
import type { BuiltInStage } from "../../shared/stages/types.js";
import { runsBranches, type StageGraph } from "../stages/stages.js";

export function getNodeRow(db: Db, id: string): NodeRow {
  const node = db.prepare("SELECT * FROM nodes WHERE id = ?").get(id) as NodeRow | undefined;
  if (!node) throw notFound(`No node ${id}`);
  return node;
}

/** Nodes follow their project's own process, or `stages.yaml`. */
export interface Graphs {
  work: StageGraph;
  /** Projects with a process of their own, by project ID. */
  projects: Map<string, StageGraph>;
}

export function graphsOf(config: AopConfig): Graphs {
  return {
    work: config.graph,
    projects: new Map([...config.projectStages].map(([id, own]) => [id, own.graph])),
  };
}

/** The process a node follows, or a new node in that project would. */
export function graphFor(graphs: Graphs, node: Pick<NodeRow, "project_id">): StageGraph {
  return graphs.projects.get(node.project_id) ?? graphs.work;
}

/** Whether a node of this type can sit on this stage under its current process. */
export function stageIsLive(graph: StageGraph, type: string, stage: string): boolean {
  if (isBuiltIn(stage) && stage !== "scheduled") return true;
  return graph.types.get(type)?.stages.has(stage) ?? false;
}

/** The built-ins where it's the human's move. */
const HUMAN_TURN_STAGES: readonly string[] = ["ask_human_question", "failed", "externally_blocked"] as const satisfies readonly BuiltInStage[];

/** The built-ins where it's the agent's move. */
const AGENT_TURN_STAGES: readonly string[] = ["splitting"] as const satisfies readonly BuiltInStage[];

export function turnOf(graph: StageGraph, node: NodeRow): Turn | null {
  if (HUMAN_TURN_STAGES.includes(node.stage)) return "human";
  if (AGENT_TURN_STAGES.includes(node.stage)) return "agent";
  if (!stageIsLive(graph, node.type, node.stage)) return null;
  // Its branches are agent stages, run for it.
  if (runsBranches(graph, node.type, node.stage)) return "agent";
  return graph.stages.get(node.stage)?.turn ?? null;
}

function outcomesOf(graph: StageGraph, node: NodeRow): Map<string, string> {
  // A scheduled node's one outcome is for the scheduler: it says where the child starts.
  if (node.stage === "scheduled") return new Map();
  return graph.types.get(node.type)?.stages.get(node.stage) ?? new Map();
}

/** The outcomes a node offers now. */
export function availableOutcomes(graphs: Graphs, node: NodeRow): Map<string, string> {
  return outcomesOf(graphFor(graphs, node), node);
}
