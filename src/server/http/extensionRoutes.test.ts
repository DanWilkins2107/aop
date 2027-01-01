import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../config/config.js";
import { openDb, type Db } from "../db/db.js";
import { notFound } from "../shared/errors.js";
import { aopHome } from "../shared/paths.js";
import { createApp } from "./api.js";
import { extendRoutes, type ListedRoute, loadServerExtensions, serverApi, type ServerExtension } from "./extensionRoutes.js";
import type { Route, RouteOverride } from "../shared/types.js";
import { makeHome } from "../../../test-shared/harness.js";

const hello: Route = { method: "GET", path: "/hello/:who", version: 1, handler: (c) => c.text(`Hello, ${c.req.param("who")}`) };

/** Wraps the route's text in brackets. */
const bracket = (id: string, version = 1): RouteOverride => ({
  id,
  version,
  async handler(c, Original) {
    const below = await Original.handler(c);
    return c.text(`[${await below.text()}]`);
  },
});

function warnings(): { list: string[]; warn: (text: string) => void } {
  const list: string[] = [];
  return { list, warn: (text) => void list.push(text) };
}

let home: string;
let db: Db;
beforeAll(() => {
  home = mkdtempSync(join(aopHome(), "ext-routes-"));
  db = openDb(join(home, "aop.db"));
});
afterAll(() => {
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const appWith = (extensionRoutes: ListedRoute[]) => createApp(db, { config: loadConfig(makeHome()), webDir: join(home, "no-web"), extensionRoutes });
const get = (routes: ListedRoute[], path: string, headers: Record<string, string> = { host: "localhost:4317" }) =>
  appWith(routes).request(path, { headers });

describe("extension routes", () => {
  it("serves an added route under the extension's prefix, behind the API's guards", async () => {
    const routes = extendRoutes([{ extension: "greet", layers: [hello] }], () => {});
    expect(routes.map((route) => route.id)).toEqual(["greet.api.GET /hello/:who"]);
    const res = await get(routes, "/api/ext/greet/hello/Ada");
    expect(await res.text()).toBe("Hello, Ada");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await get(routes, "/api/ext/greet/hello/Ada", { host: "evil.example" })).status).toBe(403);
    expect((await get(routes, "/hello/Ada")).status).not.toBe(200);
  });

  it("stacks overrides in order, each wrapping the one below", async () => {
    const id = "greet.api.GET /hello/:who";
    const extensions: ServerExtension[] = [
      { extension: "greet", layers: [hello, bracket(id)] },
      { extension: "more", layers: [bracket(id)] },
    ];
    expect(await (await get(extendRoutes(extensions, () => {}), "/api/ext/greet/hello/Ada")).text()).toBe("[[Hello, Ada]]");
  });

  it("warns about a version mismatch, a missing route and a repeated one", () => {
    const { list, warn } = warnings();
    extendRoutes([{ extension: "greet", layers: [hello, hello, bracket("greet.api.GET /hello/:who", 2), bracket("aop.api.GET /nodes")] }], warn);
    expect(list).toEqual([
      "greet's route GET /hello/:who is skipped, as it already has one.",
      "greet overrides greet.api.GET /hello/:who v2, but its route is v1.",
      "greet overrides aop.api.GET /nodes, but there's no such route.",
    ]);
  });

  it("falls back to the layer below when an override throws before calling it", async () => {
    const { list, warn } = warnings();
    const broken: RouteOverride = { id: "greet.api.GET /hello/:who", version: 1, handler: () => { throw new Error("oops"); } };
    const routes = extendRoutes([{ extension: "greet", layers: [hello, broken] }], warn);
    expect(await (await get(routes, "/api/ext/greet/hello/Ada")).text()).toBe("Hello, Ada");
    expect(list).toEqual(["greet's override of greet.api.GET /hello/:who failed, so it's skipped: oops"]);
  });

  it("passes on an API error as it is, and turns any other into a 500", async () => {
    const missing: Route = { method: "GET", path: "/missing", version: 1, handler: () => { throw notFound("No such item"); } };
    const broken: Route = { method: "POST", path: "/broken", version: 1, handler: () => { throw new Error("oops"); } };
    const routes = extendRoutes([{ extension: "greet", layers: [missing, broken] }], () => {});
    const res = await get(routes, "/api/ext/greet/missing");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { message: "No such item" } });
    const failed = await appWith(routes).request("/api/ext/greet/broken", { method: "POST", headers: { host: "localhost:4317" } });
    expect(failed.status).toBe(500);
  });
});

describe("loadServerExtensions", () => {
  function build(entries: Record<string, string | null>): string {
    const dir = mkdtempSync(join(home, "dist-"));
    const extensions = Object.entries(entries).map(([name, code]) => {
      if (code !== null) {
        mkdirSync(join(dir, name, "server"), { recursive: true });
        writeFileSync(join(dir, name, "server", "index.js"), code);
      }
      return { name, entries: code === null ? {} : { server: "server/index.js" } };
    });
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    writeFileSync(join(dir, "extension-build.json"), JSON.stringify({ extensions }));
    return dir;
  }

  it("dispatches factory calls through the live app and its guards", async () => {
    let active: ReturnType<typeof createApp> | undefined;
    const api = serverApi(() => active);
    const dir = build({
      client: 'export default api => [{ method: "GET", path: "/list", version: 1, handler: () => api.fetch("/api/projects") }];',
    });
    expect(api.ready()).toBe(false);
    const extensions = await loadServerExtensions(api, warnings().warn, dir);
    active = appWith(extendRoutes(extensions, warnings().warn));
    expect(api.ready()).toBe(true);
    const result = await api.fetch("/api/ext/client/list");
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual([]);
    const write = await api.fetch("/api/projects", {
      method: "POST",
      headers: { "x-aop-run-id": "ended", "content-type": "application/json" },
      body: "{}",
    });
    expect(await write.json()).toMatchObject({ error: { message: expect.stringContaining("has ended") } });
    const refused = await api.fetch("/api/projects", { method: "POST", headers: { origin: "https://other.test" } });
    expect(refused.status).toBe(403);
    active = undefined;
    await expect(api.fetch("/api/projects")).rejects.toThrow("isn't running");
  });

  it("loads each built server entry in order, skipping broken ones with a warning", async () => {
    const dir = build({
      good: 'export default [{ method: "GET", path: "/hi", version: 1, handler: (c) => c.text("hi") }];\n',
      webonly: null,
      throws: 'throw new Error("boom");\n',
      odd: 'export default [{ method: "TRACE", path: "/hi", version: 1, handler: () => null }];\n',
    });
    const { list, warn } = warnings();
    const loaded = await loadServerExtensions(serverApi(() => undefined), warn, dir);
    expect(loaded.map((one) => one.extension)).toEqual(["good"]);
    expect(list).toEqual([
      "throws's routes are skipped, as they failed to load: boom",
      "odd's routes are skipped, as its server entry must default-export a list of routes and overrides or a function returning one.",
    ]);
  });

  it("loads an entry's agent policy, and only its routes if that's malformed", async () => {
    const dir = build({
      policy: "export default [];\nexport const agents = { start: () => null };\n",
      odd: "export default [];\nexport const agents = { pause: () => null };\n",
    });
    const { list, warn } = warnings();
    const [policy, odd] = await loadServerExtensions(serverApi(() => undefined), warn, dir);
    expect(policy?.agents?.start).toBeTypeOf("function");
    expect(odd).toEqual({ extension: "odd", layers: [] });
    expect(list).toEqual(["odd's say in how agents run is skipped, as its agents export needs a start function."]);
  });

  it("loads nothing without a build", async () => {
    expect(await loadServerExtensions(serverApi(() => undefined), () => {}, join(home, "never-built"))).toEqual([]);
  });
});
