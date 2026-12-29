import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildExtensions, extensionsDir } from "./extensionBuild.js";
import type { Extension } from "./extensions.js";

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aop-extension-build-")));
  dirs.push(dir);
  return dir;
}

function put(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** A checkout to build into, using this repo's packages and the types extensions build against. */
function checkout(): string {
  const root = tempDir();
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "junction");
  const all = [
    join("web", "src", "extendable", "types.d.ts"),
    join("src", "cli", "shared", "types.d.ts"),
    join("src", "mcp", "shared", "types.d.ts"),
    join("src", "server", "shared", "types.d.ts"),
  ];
  for (const types of all) {
    put(join(root, types), readFileSync(types, "utf8"));
  }
  return root;
}

function extension(name: string, files: Record<string, string>): Extension {
  const path = join(tempDir(), name);
  for (const [file, content] of Object.entries(files)) put(join(path, file), content);
  const entries = (["web", "server", "cli", "mcp", "prompts"] as const).filter((kind) =>
    Object.keys(files).some((f) => f.startsWith(kind === "prompts" ? "prompts/" : `${kind}/index.`)),
  );
  return { name, path, entries };
}

const Record = z.object({
  extensions: z.array(z.object({ name: z.string(), entries: z.record(z.string(), z.string()), files: z.array(z.string()), commit: z.string().nullable() })),
  failed: z.object({ path: z.string(), problem: z.string() }).nullable(),
  problems: z.array(z.string()),
});
const record = (root: string) => Record.parse(JSON.parse(readFileSync(join(extensionsDir(root), "extension-build.json"), "utf8")));

const policyEntry = (start: string) => ({ "server/index.ts": `export default [];\nexport const agents = { start: () => (${start}) };\n` });

describe("buildExtensions", { timeout: 180_000 }, () => {
  it("compiles server and web entries from a copy, and records them", () => {
    const root = checkout();
    const ext = extension("hello", {
      "server/index.ts": [
        'import type { Route, ServerLayers } from "@aop/server";',
        'import { greet } from "./greet.js";',
        'const hi: Route = { method: "GET", path: "/hi", version: 1, handler: (c) => c.text(greet("server")) };',
        "export default [hi] satisfies ServerLayers;",
        "",
      ].join("\n"),
      "server/greet.ts": "export const greet = (who: string): string => `hello ${who}`;\n",
      "web/index.tsx": [
        'import { useState } from "react";',
        'import type { ExtendableProps } from "@aop/web";',
        "function Hello({ Original }: ExtendableProps<() => null>) {",
        "  const [n] = useState(1);",
        "  return <b>{n}<Original /></b>;",
        "}",
        'export default [{ id: "aop.test.Hello", version: 1, component: Hello }];',
        "",
      ].join("\n"),
      "package.json": '{ "type": "commonjs" }',
      "node_modules/junk/index.js": "",
    });
    const log: string[] = [];
    expect(buildExtensions(root, [ext], (line) => {
      log.push(line);
    })).toEqual([]);

    const out = join(extensionsDir(root), "hello");
    expect(readFileSync(join(out, "server", "index.js"), "utf8")).toContain('from "./greet.js"');
    // Vite bundles the web entry from its staged copy, so tsc only checks it.
    expect(existsSync(join(out, "web"))).toBe(false);
    const [built] = record(root).extensions;
    expect(built).toMatchObject({ name: "hello", commit: null, entries: { web: "../.src/hello/web/index.tsx", server: "server/index.js" } });
    expect(existsSync(join(out, "../.src/hello/web/index.tsx"))).toBe(true);
    expect(built?.files.toSorted()).toEqual(["server/greet.ts", "server/index.ts", "web/index.tsx"]);
    expect(log.join("\n")).toContain("server/greet.ts");
  });

  it("refuses an extension with a type error, naming it", () => {
    const root = checkout();
    const ext = extension("broken", { "cli/index.ts": "const n: number = 'no';\nexport default n;\n" });
    const problems = buildExtensions(root, [ext], () => {});
    expect(problems.join("\n")).toContain(`Extension "broken" (${ext.path}) didn't compile`);
    expect(record(root).problems).toEqual(problems);
    expect(record(root).failed).toEqual({ path: ext.path, problem: problems[0] });
    expect(existsSync(join(extensionsDir(root), "broken", "cli", "index.js"))).toBe(false);
  });

  it("refuses a web entry that doesn't export a list of overrides", () => {
    const root = checkout();
    const ext = extension("lone", { "web/index.tsx": "export default function Lone() {\n  return <b />;\n}\n" });
    const problems = buildExtensions(root, [ext], () => {}).join("\n");
    expect(problems).toContain('Extension "lone"');
    expect(problems).toContain("ExtensionOverride");
  });

  it("refuses a web entry whose pages aren't pages", () => {
    const root = checkout();
    const ext = extension("paged", { "web/index.tsx": 'export default [];\nexport const pages = [{ path: "/" }];\n' });
    expect(buildExtensions(root, [ext], () => {}).join("\n")).toContain("ExtensionPage");
  });

  it("compiles an mcp entry against AOP's tool types", () => {
    const root = checkout();
    const ext = extension("pr-gallery", {
      "mcp/index.ts": [
        'import { z } from "zod";',
        'import type { McpExtension, ToolDefinition, ToolOverride } from "@aop/mcp";',
        "",
        'const input = { name: z.string().describe("Who to greet.") };',
        "const hello: ToolDefinition<typeof input> = {",
        '  name: "pr_gallery_hello",',
        '  description: "Greets someone.",',
        "  input,",
        "  run: async ({ name }) => `Hello ${name}`,",
        "};",
        'const next: ToolOverride = { tool: "next", version: 1, run: (args, api, original) => original(args, api) };',
        "",
        "export default { tools: [hello], overrides: [next] } satisfies McpExtension;",
        "",
      ].join("\n"),
    });
    expect(buildExtensions(root, [ext], () => {})).toEqual([]);
    expect(record(root).extensions[0]?.entries).toEqual({ mcp: "mcp/index.js" });
    expect(readFileSync(join(extensionsDir(root), "pr-gallery", "mcp", "index.js"), "utf8")).not.toContain("@aop/mcp");
    expect(existsSync(join(extensionsDir(root), "pr-gallery", ".mcp-tools-check.js"))).toBe(false);
  });

  it("refuses an mcp entry that doesn't export its tools and overrides", () => {
    const root = checkout();
    const ext = extension("odd", { "mcp/index.ts": "export default [{ name: 'odd_tool' }];\n" });
    const problems = buildExtensions(root, [ext], () => {}).join("\n");
    expect(problems).toContain('Extension "odd"');
    expect(problems).toContain("McpExtension");
  });

  it("compiles a cli entry typed by @aop/cli, leaving out its check", () => {
    const root = checkout();
    const ext = extension("greet", {
      "cli/index.ts": [
        'import type { CliLayers, Command } from "@aop/cli";',
        'const hello: Command = { name: "hello", version: 1, usage: ["aop hello"], run: async (c) => c.log("hi") };',
        "export default [hello] satisfies CliLayers;",
        "",
      ].join("\n"),
    });
    expect(buildExtensions(root, [ext], () => {})).toEqual([]);
    const out = join(extensionsDir(root), "greet");
    expect(readFileSync(join(out, "cli", "index.js"), "utf8")).not.toContain("@aop/cli");
    expect(existsSync(join(out, ".cli-commands-check.js"))).toBe(false);
  });

  it("refuses a cli entry that doesn't export a list of commands and overrides", () => {
    const root = checkout();
    const ext = extension("odd", { "cli/index.ts": 'export default { name: "odd" };\n' });
    const problems = buildExtensions(root, [ext], () => {}).join("\n");
    expect(problems).toContain('Extension "odd"');
    expect(problems).toContain("CliLayers");
  });

  it("refuses a server entry that doesn't export a list of routes and overrides", () => {
    const root = checkout();
    const ext = extension("odd", { "server/index.ts": 'export default { path: "/odd" };\n' });
    const problems = buildExtensions(root, [ext], () => {}).join("\n");
    expect(problems).toContain('Extension "odd"');
    expect(problems).toContain("ServerLayers");
  });

  it("compiles a server entry's agent policy, and refuses a wrong one", () => {
    const root = checkout();
    expect(buildExtensions(root, [extension("policy", policyEntry('{ command: "claude" }'))], () => {})).toEqual([]);
    expect(buildExtensions(root, [extension("policy", policyEntry("{ command: 1 }"))], () => {}).join("\n")).toContain("ServerEntry");
  });

  it("refuses code outside the extension's folder", () => {
    const root = checkout();
    const ext = extension("reach", { "mcp/index.ts": 'export { x } from "../../outside.js";\n' });
    put(join(dirname(ext.path), "outside.ts"), "export const x = 1;\n");
    const problems = buildExtensions(root, [ext], () => {}).join("\n");
    expect(problems).toContain('Extension "reach"');
    expect(problems).toContain("../../outside.js");
  });

  it("copies a prompts folder, and records it", () => {
    const root = checkout();
    const ext = extension("review", { "prompts/check.md": "Check it.", "prompts/deep/more.md": "More." });
    expect(buildExtensions(root, [ext], () => {})).toEqual([]);
    const out = join(extensionsDir(root), "review");
    expect(readFileSync(join(out, "prompts", "check.md"), "utf8")).toBe("Check it.");
    expect(readFileSync(join(out, "prompts", "deep", "more.md"), "utf8")).toBe("More.");
    expect(record(root).extensions[0]?.entries).toEqual({ prompts: "prompts" });
  });

  it("drops an earlier build, so a removed extension's code goes", () => {
    const root = checkout();
    const ext = extension("gone", { "cli/index.ts": "export default [];\n" });
    expect(buildExtensions(root, [ext], () => {})).toEqual([]);
    expect(buildExtensions(root, [], () => {})).toEqual([]);
    expect(existsSync(join(extensionsDir(root), "gone"))).toBe(false);
    expect(record(root).extensions).toEqual([]);
  });
});
