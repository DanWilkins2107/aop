import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { z } from "zod";
import { extensionsDir } from "../src/cli/commands/serve/extensionBuild.js";

const ID = "virtual:aop-overrides";
const RESOLVED = `\0${ID}`;

const BuildRecord = z.object({
  extensions: z.array(z.object({ name: z.string(), entries: z.object({ web: z.string().optional() }) })),
});

/**
 * The module's code: every web entry in the checkout's last extension build, in config order, each
 * override tagged with its extension. With no build there are none.
 */
export function overridesModule(root: string): string {
  const out = extensionsDir(root);
  const record = join(out, "extension-build.json");
  const built = existsSync(record) ? BuildRecord.parse(JSON.parse(readFileSync(record, "utf8"))).extensions : [];
  const webs = built.flatMap(({ name, entries }) => (entries.web === undefined ? [] : [{ name, file: join(out, name, entries.web) }]));
  const imports = webs.map(({ file }, i) => `import ext${i} from ${JSON.stringify(file.split("\\").join("/"))};`);
  const layers = webs.map(({ name }, i) => `...ext${i}.map((o) => ({ ...o, extension: ${JSON.stringify(name)} }))`);
  return [...imports, `export default [${layers.join(", ")}];`, ""].join("\n");
}

/**
 * Serves the extensions' component overrides to `web/src/extendable`, from the checkout at `root`,
 * or none with no root, so tests see AOP's own components.
 */
export function overridesPlugin(root: string | null): Plugin {
  return {
    name: "aop-overrides",
    resolveId: (id) => (id === ID ? RESOLVED : undefined),
    load: (id) => {
      if (id === RESOLVED) return root === null ? "export default [];" : overridesModule(root);
      return null;
    },
  };
}
