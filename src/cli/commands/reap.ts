import type { ReapResult } from "../../shared/runs/types.js";
import { apiPaths } from "../../shared/http/apiPaths.js";
import { send } from "../shared/api.js";
import { onlyJson } from "../shared/args.js";
import type { Command } from "../shared/command.js";

const usage = ["aop reap [--json]"];

/** Asks the server to kill the agent processes it has lost track of, and says what it did. */
export const reap: Command = {
  name: "reap",
  version: 1,
  usage,
  async run(c, argv) {
    const json = onlyJson(argv, usage);
    const result = await send<ReapResult>(c, "POST", apiPaths.reap);
    if (json) {
      c.json(result);
      return;
    }
    if (result.killed.length === 0) c.log("Nothing to reap.");
    for (const { run_id, pid, reason } of result.killed) c.log(`Killed ${run_id} (pid ${pid}): ${reason}`);
    for (const { run_id, pid, reason } of result.skipped) c.log(`Left alone ${run_id} (pid ${pid}): ${reason}`);
  },
};
