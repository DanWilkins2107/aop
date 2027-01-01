// Extensions' API routes. `aop serve` builds each extension's `server` entry into `dist/extensions`,
// recorded in `extension-build.json`. Each entry default-exports a list (or a factory for a list) of routes to add and overrides
// of routes already there, layered in config order like the web's `extendable`. Added routes go under
// `/api/ext/<extension>`, so every API guard applies to them and two extensions' routes can't clash.
// An entry can also export `agents`, its say in how agents run, which is the orchestrator's to use.
// Its types are `@aop/server`, which is `shared/types.d.ts`; the build refuses an entry exporting anything else.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { API_PREFIX } from "../../shared/http/apiPrefix.js";
import { ApiError } from "../shared/errors.js";
import type { AgentPolicy, Method, Route, RouteOverride, ServerApi, ServerLayers } from "../shared/types.js";

/** One extension's `server` entry: what it adds and overrides. */
export interface ServerExtension {
  extension: string;
  layers: ServerLayers;
  agents?: AgentPolicy;
}

/** A route as the server mounts it: its ID, and the extension that added it. */
export interface ListedRoute extends Route {
  id: string;
  extension: string;
}

type Warn = (text: string) => void;

const BUILT = fileURLToPath(new URL("../../../dist/extensions", import.meta.url));

const METHODS: readonly Method[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const isRoute = (layer: Route | RouteOverride): layer is Route => "method" in layer;

/** Whether the error is how a route answers on purpose, which an override passes on as it is. */
const isOutcome = (error: unknown) => error instanceof ApiError || error instanceof HTTPException;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Where `extension`'s routes are served. */
const extensionPrefix = (extension: string): string => `${API_PREFIX}/ext/${extension}`;

/**
 * Stacks `layer` on `below`. If the override throws before calling `Original`, it's skipped with
 * a warning and `below` answers; once `Original` has run, its errors are the route's.
 */
function layered(extension: string, layer: RouteOverride, below: ListedRoute, warn: Warn): ListedRoute {
  return {
    ...below,
    async handler(c) {
      let reached = false;
      const Original: Route = {
        ...below,
        handler: (oc) => {
          reached = true;
          return below.handler(oc);
        },
      };
      try {
        return await layer.handler(c, Original);
      } catch (error) {
        if (reached || isOutcome(error)) throw error;
        warn(`${extension}'s override of ${layer.id} failed, so it's skipped: ${messageOf(error)}`);
        return below.handler(c);
      }
    },
  };
}

/** Adds `route` from `extension`, unless it already has one at that method and path. */
function add(list: ListedRoute[], extension: string, route: Route, warn: Warn): void {
  const id = `${extension}.api.${route.method} ${route.path}`;
  if (list.some((other) => other.id === id)) {
    warn(`${extension}'s route ${route.method} ${route.path} is skipped, as it already has one.`);
    return;
  }
  list.push({ ...route, id, extension });
}

function override(list: ListedRoute[], extension: string, layer: RouteOverride, warn: Warn): void {
  const index = list.findIndex((route) => route.id === layer.id);
  const below = list[index];
  if (below === undefined) {
    warn(`${extension} overrides ${layer.id}, but there's no such route.`);
    return;
  }
  if (layer.version !== below.version) warn(`${extension} overrides ${layer.id} v${layer.version}, but its route is v${below.version}.`);
  list[index] = layered(extension, layer, below, warn);
}

/** The routes `extensions` add, layered in order. Each extension can override what an earlier one added. */
export function extendRoutes(extensions: readonly ServerExtension[], warn: Warn): ListedRoute[] {
  const list: ListedRoute[] = [];
  for (const { extension, layers } of extensions) {
    for (const layer of layers) {
      if (isRoute(layer)) add(list, extension, layer, warn);
      else override(list, extension, layer, warn);
    }
  }
  return list;
}

/** Mounts each route under its extension's prefix. An unexpected error names the route, and is a 500. */
export function mountExtensionRoutes(app: Hono, routes: readonly ListedRoute[]): void {
  for (const { id, method, path, extension, handler } of routes) {
    app.on(method, `${extensionPrefix(extension)}${path}`, async (c: Context) => {
      try {
        return await handler(c);
      } catch (error) {
        if (isOutcome(error)) throw error;
        throw new Error(`Route ${id} failed`, { cause: error });
      }
    });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Whether `value` is a layer an entry can export: a route, or an override. */
function isLayer(value: unknown): value is Route | RouteOverride {
  if (!isRecord(value) || typeof value.version !== "number" || typeof value.handler !== "function") return false;
  if ("method" in value) {
    const { path } = value;
    return METHODS.includes(value.method as Method) && typeof path === "string" && path.startsWith("/") && !path.split("/").includes("..");
  }
  return typeof value.id === "string";
}

const isPolicy = (value: unknown): value is AgentPolicy =>
  isRecord(value) && typeof value.start === "function" && (value.pause === undefined || typeof value.pause === "function");

/** The built extensions with a `server` entry, in config order, from `extension-build.json`. */
function builtEntries(dir: string): { extension: string; file: string }[] {
  const record = join(dir, "extension-build.json");
  if (!existsSync(record)) return [];
  const parsed: unknown = JSON.parse(readFileSync(record, "utf8"));
  const built: unknown[] = isRecord(parsed) && Array.isArray(parsed.extensions) ? parsed.extensions : [];
  return built.flatMap((one) => {
    if (!isRecord(one) || typeof one.name !== "string" || !isRecord(one.entries) || typeof one.entries.server !== "string") return [];
    return [{ extension: one.name, file: join(dir, one.name, one.entries.server) }];
  });
}

/** Extensions load before the server can bind and may still have timers during shutdown. */
export function serverApi(current: () => Hono | undefined): ServerApi {
  return {
    ready: () => current() !== undefined,
    async fetch(path, init) {
      const app = current();
      if (!app) throw new Error("The API isn't running");
      const request = new Request(`http://localhost${path}`, init);
      request.headers.set("host", "localhost");
      return app.fetch(request);
    },
  };
}

async function loadOne(api: ServerApi, extension: string, file: string, warn: Warn): Promise<ServerExtension | null> {
  let loaded: unknown;
  let agents: unknown;
  try {
    const module: unknown = await import(pathToFileURL(file).href);
    if (isRecord(module)) ({ default: loaded, agents } = module);
    if (typeof loaded === "function") loaded = loaded(api);
  } catch (error) {
    warn(`${extension}'s routes are skipped, as they failed to load: ${messageOf(error)}`);
    return null;
  }
  if (!Array.isArray(loaded) || !loaded.every((layer) => isLayer(layer))) {
    warn(`${extension}'s routes are skipped, as its server entry must default-export a list of routes and overrides or a function returning one.`);
    return null;
  }
  if (agents === undefined) return { extension, layers: loaded };
  if (isPolicy(agents)) return { extension, layers: loaded, agents };
  warn(`${extension}'s say in how agents run is skipped, as its agents export needs a start function.`);
  return { extension, layers: loaded };
}

/** Each built extension's `server` entry, from `dir`. One that fails to load is skipped with a warning, so the rest still work. */
export async function loadServerExtensions(api: ServerApi, warn: Warn, dir = BUILT): Promise<ServerExtension[]> {
  const loaded: ServerExtension[] = [];
  for (const { extension, file } of builtEntries(dir)) {
    const one = await loadOne(api, extension, file, warn);
    if (one !== null) loaded.push(one);
  }
  return loaded;
}
