// The commands of the stage a node is on, as the poller runs them, and its past runs.

import type { RouteContext } from "./routeContext.js";
import { routes } from "./routes.js";

export function commandRoutes({ app, commandPoller }: RouteContext): void {
  app.get(routes.nodeAction("commands"), (c) => c.json(commandPoller().view(c.req.param("id"))));
}
