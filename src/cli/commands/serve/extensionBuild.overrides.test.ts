import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { buildExtensions } from "./extensionBuild.js";
import type { Extension } from "./extensions.js";
import { overridesModule, overridesPlugin } from "../../../../web/overridesPlugin.js";

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aop-overrides-")));
  dirs.push(dir);
  return dir;
}

function put(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** A checkout to build extensions into, using this repo's packages and web types. */
function checkout(): string {
  const root = tempDir();
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "junction");
  const types = join("web", "src", "extendable", "types.d.ts");
  put(join(root, types), readFileSync(types, "utf8"));
  return root;
}

function webExtension(name: string, index: string): Extension {
  const path = join(tempDir(), name);
  put(join(path, "web", "index.tsx"), index);
  return { name, path, entries: ["web"] };
}

const isComponent = (value: unknown): value is FunctionComponent<{ source: string }> => typeof value === "function";

function component(value: unknown): FunctionComponent<{ source: string }> {
  if (!isComponent(value)) throw new Error("not a component");
  return value;
}

/** Wraps Markdown in a `<section>` carrying `label`. */
const wrapMarkdown = (label: string) =>
  [
    'import type { ExtendableProps } from "@aop/web";',
    "type Props = ExtendableProps<(props: { source: string; inline?: boolean }) => null>;",
    `const Wrap = ({ Original, ...props }: Props) => <section title="${label}"><Original {...props} /></section>;`,
    'export default [{ id: "aop.common.Markdown", version: 1, component: Wrap }];',
    "",
  ].join("\n");

describe("overridesPlugin", { timeout: 120_000 }, () => {
  it("serves none before any extension build", () => {
    expect(overridesModule(tempDir())).toContain("const entries = [];");
  });

  it("stacks the built extensions' overrides on AOP's components, in config order", async () => {
    const root = checkout();
    const inner = webExtension("inner", wrapMarkdown("inner"));
    const page = 'export const pages = [{ path: "/", component: () => <p>Hello</p> }];\n';
    const outer = webExtension("outer", wrapMarkdown("outer") + page);
    const promptsOnly: Extension = { name: "prompts-only", path: join(tempDir(), "prompts-only"), entries: ["prompts"] };
    put(join(promptsOnly.path, "prompts", "hello.md"), "Hello\n");
    expect(buildExtensions(root, [inner, outer, promptsOnly], () => {})).toEqual([]);

    const server = await createServer({
      configFile: false,
      root: resolve("web"),
      logLevel: "silent",
      appType: "custom",
      oxc: { jsx: { runtime: "automatic" } },
      plugins: [overridesPlugin(root)],
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    try {
      const module = await server.ssrLoadModule(resolve("web/src/components/Markdown.tsx"));
      const Markdown = component(module["Markdown"]);
      expect(renderToStaticMarkup(createElement(Markdown, { source: "hi" }))).toBe(
        '<section title="outer"><section title="inner"><div class="markdown"><p>hi</p></div></section></section>',
      );
      expect(await server.ssrLoadModule("virtual:aop-overrides")).toMatchObject({
        extensions: ["inner", "outer", "prompts-only"],
        pages: [{ path: "/", extension: "outer" }],
      });
    } finally {
      await server.close();
    }
  });
});
