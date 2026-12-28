// The process page's view of `stages.yaml`. Not to be
// confused with `osProcesses.ts`, which is about operating system processes.

import type { ProcessView } from "../../shared/stages/types.js";
import type { AopConfig } from "./config.js";
import { describeStages } from "../stages/stages.js";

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
  };
}
