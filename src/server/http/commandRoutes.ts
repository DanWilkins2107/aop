// The commands of the stage a node is on, as the poller runs them.

import type { RouteContext } from "./routeContext.js";
import { routes } from "./routes.js";

export function commandRoutes({ app, commandPoller }: RouteContext): void {
  app.get(routes.nodeAction("commands"), (c) => c.json(commandPoller().views(c.req.param("id"))));
}
