import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtensionView } from "../../shared/extensions/types.js";
import { harness, makeHome, writeFiles } from "../../../test-shared/harness.js";
import { ConfigError } from "../shared/errors.js";
import { aopHome } from "../shared/paths.js";
import { EXTENSION_CATALOGUE } from "./extensionCatalogue.js";
import { listExtensions } from "./extensionList.js";

const tempDir = () => realpathSync(mkdtempSync(join(aopHome(), "extension-list-")));

/** Makes an extension's folder called `name`. */
function folder(name: string): string {
  const path = join(tempDir(), name);
  mkdirSync(path);
  return path;
}

const homeListing = (...paths: string[]) => makeHome({ "config.yaml": `extensions: ${JSON.stringify(paths)}\n` });

function build(record: object): string {
  const dir = tempDir();
  writeFiles(dir, { "extension-build.json": JSON.stringify(record) });
  return dir;
}

const find = (name: string, home: string, built: string) => listExtensions(home, built).find((one) => one.name === name);

describe("listExtensions", () => {
  it("lists the catalogue, with where each one is, when none are installed", () => {
    const list = listExtensions(makeHome({ "config.yaml": "stages: ./stages.yaml\n" }), tempDir());
    expect(list.map(({ name }) => name)).toEqual(EXTENSION_CATALOGUE.map(({ id }) => id));
    expect(list.every(({ installed }) => installed === null)).toBe(true);
    expect(list.find(({ name }) => name === "retry-at")?.url).toBe("https://github.com/DanWilkins2107/aop-extensions/tree/HEAD/retry-at");
  });

  it("matches an installed extension to the catalogue by its folder's name", () => {
    const path = folder("retry-at");
    const list = listExtensions(homeListing(path), build({ extensions: [{ path, entries: { web: "w", server: "s" } }], failed: null }));
    expect(list.filter(({ name }) => name === "retry-at")).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "retry-at", installed: { path, entries: ["web", "server"], problem: null } });
    expect(list[0]?.url).not.toBeNull();
  });

  it("lists an installed extension the catalogue doesn't have", () => {
    const path = folder("mine");
    const built = build({ extensions: [{ path, entries: { cli: "c" } }] });
    expect(find("mine", homeListing(path), built)).toEqual({ name: "mine", description: null, url: null, installed: { path, entries: ["cli"], problem: null } });
  });

  it("says why an extension isn't in the build", () => {
    const [broken, later] = [folder("broken"), folder("later")];
    const gone = join(tempDir(), "gone");
    const home = homeListing(broken, later, gone);
    const built = build({ extensions: [], failed: { path: broken, problem: "It didn't compile" } });
    expect(find("broken", home, built)?.installed?.problem).toBe("It didn't compile");
    expect(find("later", home, built)?.installed?.problem).toContain("isn't in the latest build");
    expect(find("gone", home, built)?.installed?.problem).toContain("doesn't exist");
  });

  it("refuses a list it can't read", () => {
    expect(() => listExtensions(makeHome({ "config.yaml": "extensions: nope\n" }), tempDir())).toThrow(ConfigError);
  });
});

it("GET /api/extensions answers with the list", async () => {
  const h = harness();
  const { status, body } = await h.call<ExtensionView[]>("GET", "/api/extensions");
  h.close();
  expect(status).toBe(200);
  expect(body.map(({ name }) => name)).toEqual(EXTENSION_CATALOGUE.map(({ id }) => id));
});

describe("EXTENSION_CATALOGUE", () => {
  it("gives each extension an ID of its own, which is its folder's name", () => {
    const ids = EXTENSION_CATALOGUE.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { id, repo, folder: inRepo } of EXTENSION_CATALOGUE) {
      expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(basename(inRepo ?? repo)).toBe(id);
    }
  });
});
