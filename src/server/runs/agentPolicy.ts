// Extensions' say in how agents run: which command and environment each starts with, or that it waits,
// and when a running one pauses. Several extensions' policies apply in config order.

import type { Db } from "../db/db.js";
import type { BranchRow, NodeRow } from "../nodes/nodes.js";
import type { AgentFailure, AgentPolicy, AgentStart } from "../shared/types.js";
import { logPathFor } from "./runLog.js";
import { resumableRun } from "./runs.js";

/**
 * One policy from several. The first to hold or fail a launch does; otherwise a later one's command and
 * variables win. A policy that throws holds the launch, as it may have meant to, and pauses nothing.
 */
export function combinePolicies(policies: readonly AgentPolicy[]): Required<AgentPolicy> {
  return {
    start(launch) {
      const combined: AgentStart = {};
      try {
        for (const policy of policies) {
          const start = policy.start(launch);
          if (start === null || "fail" in start) return start;
          if (start.command !== undefined) combined.command = start.command;
          combined.env = { ...combined.env, ...start.env };
        }
      } catch (error) {
        console.error(error);
        return null;
      }
      return combined;
    },
    pause(runId) {
      for (const policy of policies) {
        try {
          const reason = policy.pause?.(runId) ?? null;
          if (reason !== null) return reason;
        } catch (error) {
          console.error(error);
        }
      }
      return null;
    },
  };
}

/** Asks the policy how to start the run `id`, before it's opened. Null to leave its node queued. */
export function startFor(
  db: Db,
  policy: AgentPolicy,
  id: string,
  on: { node: NodeRow; branch: BranchRow | undefined; running: readonly string[] },
): AgentStart | AgentFailure | null {
  const { node, branch, running } = on;
  return policy.start({
    run_id: id,
    node_id: node.id,
    project_id: node.project_id,
    stage: branch?.stage ?? node.stage,
    log_path: logPathFor(id),
    resumes: resumableRun(db, node.id, branch?.id ?? null)?.id ?? null,
    running,
  });
}
