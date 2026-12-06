import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { buildExtensions, extensionsDir } from "../src/cli/commands/serve/extensionBuild.js";
import { readExtensions } from "../src/cli/commands/serve/extensions.js";
import { stackOverrides } from "../web/src/extendable/stackOverrides.js";
import type { OverrideLayer } from "../web/src/extendable/types.js";

const SAMPLE = resolve("test-shared/fixtures/sample-extension");

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aop-sample-extension-")));
  dirs.push(dir);
  return dir;
}

describe("the sample extension", { timeout: 60_000 }, () => {
  it("loads from config, builds, and wraps the component it overrides", async () => {
    const home = tempDir();
    writeFileSync(join(home, "config.yaml"), `stages: ./stages.yaml\nextensions:\n  - ${JSON.stringify(SAMPLE)}\n`);
    const read = readExtensions(home);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    expect(read.extensions).toEqual([{ name: "sample-extension", path: realpathSync(SAMPLE), entries: ["web"] }]);

    const root = tempDir();
    symlinkSync(resolve("node_modules"), join(root, "node_modules"), "junction");
    const types = join("web", "src", "extendable", "types.d.ts");
    cpSync(types, join(root, types));
    expect(buildExtensions(root, read.extensions, () => {})).toEqual([]);

    // Web entries are only type-checked; this imports the staged source, as Vite would bundle it.
    const built = join(extensionsDir(root), ".src", "sample-extension", "web", "index.tsx");
    const { default: overrides } = (await import(pathToFileURL(built).href)) as { default: Omit<OverrideLayer, "extension">[] };
    const layers = overrides.map((override) => ({ ...override, extension: "sample-extension" }));
    const Base: FunctionComponent<{ error: unknown }> = ({ error }) => createElement("b", null, String(error));
    const Stacked = stackOverrides("aop.common.ErrorNotice", 1, Base, layers);
    expect(renderToStaticMarkup(createElement(Stacked, { error: "Down" }))).toBe(
      '<div class="sample-extension"><b>Down</b><p>Still failing? Restart AOP.</p></div>',
    );
  });
});
