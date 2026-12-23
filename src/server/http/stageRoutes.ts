// The process and the config as loaded at start, and the files they're edited in. Saves apply on restart.

import { apiPaths } from "../../shared/http/apiPaths.js";
import { describeConfig } from "../config/config.js";
import { listConfigFiles, saveConfigFile } from "../config/configFiles.js";
import { listExtensions } from "../config/extensionList.js";
import { describeProcess } from "../config/processView.js";
import { graphFor, graphsOf } from "../nodes/nodes.js";
import { getProject, listProjects } from "../projects/projects.js";
import { describeStages, EMPTY_GRAPH } from "../stages/stages.js";
import { configFileBody } from "./requests.js";
import { readBody, type RouteContext } from "./routeContext.js";
import { at } from "./routes.js";

export function stageRoutes({ app, db, config }: RouteContext): void {
  const graphs = graphsOf(config);
  // The shared process, or with `?project=` the one that project follows.
  app.get(at(apiPaths.stages), (c) => {
    const project = c.req.query("project");
    if (project === undefined) return c.json(describeStages(config.graph));
    const projectId = getProject(db, project).id;
    return c.json(describeStages(graphFor(graphs, { kind: "work", project_id: projectId })));
  });
  // For the process page, which still answers when the config is invalid, listing the problems.
  app.get(at(apiPaths.process), (c) => c.json(describeProcess(config)));

  app.get(at(apiPaths.improvementStages), (c) => c.json(describeStages(config.improvementGraph ?? EMPTY_GRAPH)));

  app.get(at(apiPaths.config), (c) => c.json(describeConfig(config)));
  app.get(at(apiPaths.configFiles), (c) => c.json(listConfigFiles()));
  app.get(at(apiPaths.extensions), (c) => c.json(listExtensions()));
  app.put(at(apiPaths.configFiles), async (c) => c.json(saveConfigFile(await readBody(c, configFileBody), listProjects(db))));
}
