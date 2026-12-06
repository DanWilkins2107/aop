// Compiles the registered extensions into `dist/extensions`, from a copy taken now, so later edits to
// an extension's folder can't reach a running AOP. Type errors fail the build. What went in is
// recorded in `dist/extensions/extension-build.json`. Web entries are only type-checked: Vite bundles
// their staged copy into AOP's own web build.

import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { noCwdLookupEnv } from "../../../shared/os/noCwdLookupEnv.js";
import { ENTRIES, type EntryKind, type Extension, SKIPPED } from "./extensions.js";

const NODE_ENTRIES: EntryKind[] = ["server", "cli", "mcp"];

const NODE_OPTIONS = {
  target: "ES2023",
  lib: ["ES2023"],
  module: "NodeNext",
  moduleResolution: "NodeNext",
  types: ["node"],
  // So imports from `@aop/mcp`, which has no runtime code, must be `import type`.
  verbatimModuleSyntax: true,
};
const WEB_OPTIONS = {
  target: "ES2022",
  lib: ["ES2023", "DOM", "DOM.Iterable"],
  module: "ESNext",
  moduleResolution: "Bundler",
  jsx: "react-jsx",
  types: [],
  // So imports from `@aop/web`, which has no runtime code, must be `import type`.
  verbatimModuleSyntax: true,
};

/** The import extensions get AOP's web types from, and the file it resolves to in the checkout. */
const WEB_API = { specifier: "@aop/web", file: join("web", "src", "extendable", "types.d.ts") };
/** The import extensions get AOP's MCP tool types from, and the file it resolves to in the checkout. */
const MCP_API = { specifier: "@aop/mcp", file: join("src", "mcp", "shared", "types.d.ts") };
/** Checks a web entry's default export, in its staged copy. */
const WEB_CHECK = ".web-overrides-check.ts";
/** Checks an mcp entry's default export, in its staged copy. */
const MCP_CHECK = ".mcp-tools-check.ts";

interface Built {
  name: string;
  path: string;
  /** The git commit it was built from, or null outside a git repo. */
  commit: string | null;
  /** Whether it had changes not in that commit. */
  dirty: boolean;
  /**
   * Each entry's file, relative to its folder in `dist/extensions`: compiled for the node entries,
   * and the staged source for `web`.
   */
  entries: Partial<Record<EntryKind, string>>;
  /** Every file copied in, relative to the extension. */
  files: string[];
}

/** Where the build goes, under the checkout. */
export const extensionsDir = (root: string): string => join(root, "dist", "extensions");

/** Every file under `dir`, relative to it, with `/` separators. */
function filesIn(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesIn(path, base) : [relative(base, path).split("\\").join("/")];
  });
}

function git(cwd: string, args: string[]): string | null {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...noCwdLookupEnv } });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** Copies the extension, minus `SKIPPED` and package.json files, which could make its code CommonJS. */
function copy(extension: Extension, to: string): void {
  cpSync(extension.path, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => !SKIPPED.has(basename(source)) && basename(source) !== "package.json",
  });
}

const posix = (path: string): string => path.split("\\").join("/");

interface ExportCheck {
  /** Where `type` comes from. */
  api: string;
  type: string;
  /** What the default export must satisfy, made of `type`. */
  shape: string;
  entry: string;
  /** The rule, for a human reading tsc's report. */
  rule: string;
}

/** A file that fails to type-check unless the entry's default export satisfies the shape. */
function exportCheck({ api, type, shape, entry, rule }: ExportCheck): string {
  return [`import type { ${type} } from "${api}";`, `import exported from "./${entry}";`, "", `// ${rule}`, `exported satisfies ${shape};`, ""].join("\n");
}

/** Type-checks one group of entries, emitting the node ones. Returns tsc's report if it failed. */
function compile(root: string, name: string, side: "node" | "web", kinds: EntryKind[]): string | null {
  if (kinds.length === 0) return null;
  const sources = join(extensionsDir(root), ".src");
  const tsconfig = join(sources, `${name}.${side}.json`);
  const shared = { strict: true, skipLibCheck: true, rootDir: `./${name}` };
  const typesOf = (api: { specifier: string; file: string }) => ({ [api.specifier]: [posix(relative(sources, join(root, api.file)))] });
  const compilerOptions =
    side === "node"
      ? { ...NODE_OPTIONS, ...shared, noEmitOnError: true, outDir: `../${name}`, paths: typesOf(MCP_API) }
      : { ...WEB_OPTIONS, ...shared, noEmit: true, paths: typesOf(WEB_API) };
  const files = kinds.map((kind) => `./${name}/${ENTRIES[kind]}`);
  const checks: [string, string][] = [];
  if (side === "web") {
    const rule = "web/index.tsx must default-export a list of overrides.";
    checks.push([WEB_CHECK, exportCheck({ api: WEB_API.specifier, type: "ExtensionOverride", shape: "readonly ExtensionOverride[]", entry: "web/index.js", rule })]);
  }
  if (kinds.includes("mcp")) {
    const rule = "mcp/index.ts must default-export its tools and overrides.";
    checks.push([MCP_CHECK, exportCheck({ api: MCP_API.specifier, type: "McpExtension", shape: "McpExtension", entry: "mcp/index.js", rule })]);
  }
  for (const [file, text] of checks) {
    writeFileSync(join(sources, name, file), text);
    files.push(`./${name}/${file}`);
  }
  writeFileSync(tsconfig, JSON.stringify({ compilerOptions, files }, null, 2));
  const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
  const result = spawnSync(process.execPath, [tsc, "-p", tsconfig], { cwd: sources, encoding: "utf8" });
  if (result.status === 0) return null;
  return `${result.stdout}${result.stderr}`.trim() || `tsc exited with ${result.status ?? result.signal}`;
}

function buildOne(root: string, extension: Extension): Built | string {
  const { name } = extension;
  const staged = join(extensionsDir(root), ".src", name);
  copy(extension, staged);
  const files = filesIn(staged);
  const node = NODE_ENTRIES.filter((kind) => extension.entries.includes(kind));
  const web = extension.entries.includes("web") ? (["web"] as EntryKind[]) : [];
  for (const [side, kinds] of [["node", node], ["web", web]] as const) {
    const failed = compile(root, name, side, kinds);
    if (failed !== null) return `Extension "${name}" (${extension.path}) didn't compile:\n${failed}`;
  }
  const entry = (kind: EntryKind) => (kind === "web" ? `../.src/${name}/${ENTRIES.web}` : ENTRIES[kind].replace(/\.ts$/, ".js"));
  const entries = Object.fromEntries(extension.entries.map((kind) => [kind, entry(kind)]));
  const commit = git(extension.path, ["rev-parse", "HEAD"]);
  const dirty = commit !== null && (git(extension.path, ["status", "--porcelain"]) ?? "") !== "";
  return { name, path: extension.path, commit, dirty, entries, files };
}

/**
 * Builds `extensions` into the checkout at `root`, replacing any earlier build, so a removed
 * extension's code goes too. Logs each file it compiles in. Returns the problems, empty if it built.
 */
export function buildExtensions(root: string, extensions: Extension[], log: (line: string) => void): string[] {
  const out = extensionsDir(root);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, ".src"), { recursive: true });
  // Their compiled code is ES modules, whatever the extension's own package.json says.
  writeFileSync(join(out, "package.json"), `${JSON.stringify({ type: "module" })}\n`);

  const built: Built[] = [];
  let problem: string | null = null;
  for (const extension of extensions) {
    const result = buildOne(root, extension);
    if (typeof result === "string") {
      problem = result;
      break;
    }
    log(`Built extension "${result.name}" from ${result.path}: ${result.files.join(", ")}`);
    built.push(result);
  }
  const record = { built_at: new Date().toISOString(), extensions: built, problems: problem === null ? [] : [problem] };
  writeFileSync(join(out, "extension-build.json"), `${JSON.stringify(record, null, 2)}\n`);
  return record.problems;
}
