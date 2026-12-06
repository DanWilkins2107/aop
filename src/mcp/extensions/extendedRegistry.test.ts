import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REGISTRY } from "../tools/registry.js";
import { extendedRegistry } from "./extendedRegistry.js";

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

/** A `dist/extensions` as the build leaves it, with these compiled `mcp` entries, in config order. */
function built(entries: Record<string, string | null>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aop-mcp-extensions-")));
  dirs.push(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  const extensions = Object.entries(entries).map(([name, code]) => {
    if (code === null) return { name, entries: { cli: "cli/index.js" } };
    const file = join(dir, name, "mcp", "index.js");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, code);
    return { name, entries: { mcp: "mcp/index.js" } };
  });
  writeFileSync(join(dir, "extension-build.json"), JSON.stringify({ extensions, problems: [] }));
  return dir;
}

const tool = (name: string) => `export default { tools: [{ name: "${name}", description: "Says hi.", input: {}, run: async () => "hi" }] };\n`;

describe("extendedRegistry", () => {
  it("is AOP's tools when nothing was built", async () => {
    expect(await extendedRegistry(join(tmpdir(), "aop-no-such-build"))).toEqual(REGISTRY);
  });

  it("adds the built extensions' tools, skipping those with no mcp entry", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const tools = await extendedRegistry(built({ greeter: tool("greeter_hi"), quiet: null }));
    expect(tools.map((t) => t.name)).toEqual([...REGISTRY.map((t) => t.name), "greeter_hi"]);
    expect(console.log).toHaveBeenCalledWith('Extension "greeter" adds MCP tools [greeter_hi] and overrides []');
  });

  it("refuses to start on a clash, naming the extension", async () => {
    const dir = built({ a: tool("a_b_hi"), "a-b": tool("a_b_hi") });
    await expect(extendedRegistry(dir)).rejects.toThrow(/Extension "a-b": tool a_b_hi is already the "a" extension's/);
  });

  it("refuses to start when an entry won't load", async () => {
    const dir = built({ broken: 'throw new Error("no");\n' });
    await expect(extendedRegistry(dir)).rejects.toThrow(/Extension "broken": mcp\/index.ts failed to load: no/);
  });

  it("refuses to start on a build record it can't read", async () => {
    const dir = built({});
    writeFileSync(join(dir, "extension-build.json"), "{");
    await expect(extendedRegistry(dir)).rejects.toThrow(/extension-build.json can't be read/);
  });
});
