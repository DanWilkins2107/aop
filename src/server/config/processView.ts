// The process page's view of `stages.yaml`. Not to be
// confused with `osProcesses.ts`, which is about operating system processes.

import type { ProcessView } from "../../shared/stages/types.js";
import type { AopConfig } from "./config.js";
import { describeStages, type StageGraph } from "../stages/stages.js";

/** The stage that agents once saved proposals from, in the improvement pipeline AOP used to ship. */
const OLD_SAVE_STAGE = "save_locally";

/** Says so when the improvement pipeline still sends improvements to an agent to be saved, which no agent can do now. */
function improvementNotes(graph: StageGraph | null, path: string | null): string[] {
  if (graph?.stages.get(OLD_SAVE_STAGE)?.turn !== "agent") return [];
  return [
    `${path} still has the agent stage "${OLD_SAVE_STAGE}". Agents can no longer write proposals to real files, so remove ` +
      "that stage and the outcomes leading to it. A human saves from the improvement's page instead, with Save locally at a " +
      "human stage. An improvement waiting at that stage can be moved back to review with Force stage.",
  ];
}

/** What the process page draws: the processes this server loaded when it started. */
export function describeProcess(config: AopConfig): ProcessView {
  return {
    stages_path: config.stagesPath,
    problems: [],
    process: describeStages(config.graph),
    project_processes: [...config.projectStages].map(([project_id, own]) => ({
      project_id,
      stages_path: own.path,
      process: describeStages(own.graph),
    })),
    improvement_stages_path: config.improvementStagesPath,
    improvement_process: config.improvementGraph === null ? null : describeStages(config.improvementGraph),
    improvement_notes: improvementNotes(config.improvementGraph, config.improvementStagesPath),
  };
}
