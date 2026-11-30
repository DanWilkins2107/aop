// Proposals are stored here; only apply writes files, only for a human, and only where allowedTarget says.
// It has no MCP tool.

import { apiPaths } from "../../shared/http/apiPaths.js";
import { EVERYTHING } from "../db/changes.js";
import { applyProposals } from "../improvements/applyProposals.js";
import { createImprovement, getImprovement, listImprovements, listProposals, propose, withdraw } from "../improvements/improvements.js";
import { applyBody, improvementBody, proposalBody, withdrawBody } from "./requests.js";
import { readBody, type RouteContext } from "./routeContext.js";
import { at, routes } from "./routes.js";

export function improvementRoutes({ app, db, config, touch }: RouteContext): void {
  app.get(at(apiPaths.improvements), (c) => c.json(listImprovements(db, config)));
  app.post(at(apiPaths.improvements), async (c) => c.json(createImprovement(db, config, await readBody(c, improvementBody)), 201));
  app.get(routes.improvement, (c) => c.json(getImprovement(db, config, c.req.param("id"))));
  app.get(routes.improvementAction("proposals"), (c) => c.json(listProposals(db, config, c.req.param("id"))));
  app.put(routes.improvementAction("proposals"), async (c) =>
    c.json(propose(db, config, c.req.param("id"), await readBody(c, proposalBody))),
  );
  app.delete(routes.improvementAction("proposals"), async (c) =>
    c.json(withdraw(db, config, c.req.param("id"), await readBody(c, withdrawBody))),
  );
  // Applying writes real files, which can include stage prompts. Those apply when `aop serve` restarts.
  app.post(routes.improvementAction("apply"), async (c) => {
    touch(c, EVERYTHING);
    return c.json(applyProposals(db, config, c.req.param("id"), await readBody(c, applyBody)));
  });
}
