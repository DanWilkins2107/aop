import type { AgentProcessView } from "../../shared/runs/types.js";
import { apiPaths } from "../../shared/http/apiPaths.js";
import { send } from "../shared/api.js";
import { onlyJson } from "../shared/args.js";
import type { Command } from "../shared/command.js";

const usage = ["aop ps [--json]"];

/** Lists the agent processes the server knows of. */
export const ps: Command = {
  name: "ps",
  version: 1,
  usage,
  async run(c, argv) {
    const json = onlyJson(argv, usage);
    const agents = await send<AgentProcessView[]>(c, "GET", apiPaths.agents);
    if (json) {
      c.json(agents);
      return;
    }
    if (agents.length === 0) {
      c.log("No agents running.");
      return;
    }
    for (const agent of agents) {
      const identity = agent.identity === "confirmed" ? "" : "  (unverified)";
      const where = agent.node_title === null ? "(node deleted)" : `[${agent.stage}] ${agent.node_title}`;
      c.log(`${agent.run_id}  pid ${agent.pid}  ${agent.status}${identity}  node ${agent.node_id}  ${where}`);
    }
  },
};
