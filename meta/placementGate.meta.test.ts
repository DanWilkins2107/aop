import { expect, it } from "vitest";
import { type Layout, placementProblems } from "./placementGate.js";
import { repoFiles } from "./repo.js";

// One entry per folder whose layout is settled. What each subfolder is for is in the
// `aop-conventions` skill.
const LAYOUT: Layout = {
  // A folder per concept, nested if a concept needs its own shared part. Nothing at the root.
  "src/shared": /^(\w+\/)+\w+(\.test)?\.ts$/,
  // `server.ts` alone at the root, a file per tool (or a folder, once it needs a second file), and
  // what two or more files of mcp use (its types a declaration file, which extensions build against),
  // how extensions change the tools, and the helpers tests in two or more of its folders use.
  // `main.ts` (the bin) and `cli.ts` (which finds and runs a command) alone at the root, a file per
  // command (or a folder, once it needs a second file) with `registry.ts` listing them, and what two
  // or more files of cli use (its types a declaration file, as for mcp), and the helpers tests in two or more of its folders use.
  "src/cli": /^((main|cli)(\.test)?\.ts|commands\/(\w+\/)?\w+((\.\w+)?\.test)?\.ts|shared\/(\w+(\.test|\.helpers)?|types\.d)\.ts|test-shared\/\w+\.helpers\.ts)$/,
  "src/mcp": /^(server(\.test)?\.ts|tools\/(\w+\/)?\w+(\.test)?\.ts|shared\/(\w+(\.test|\.helpers)?|types\.d)\.ts|extensions\/\w+(\.test|\.helpers)?\.ts|test-shared\/\w+\.helpers\.ts)$/,
  // `main.ts` (the entry), `serve.ts` (which starts everything) and the port override tests use alone at
  // the root; a folder per concept, and the platform folders below them (shared's types a declaration file, as for mcp). No deeper.
  "src/server":
    /^((main|serve|testMcpPortEnv)((\.\w+)?\.test)?\.ts|(nodes|stages|runs|schedule|improvements|projects|config|http|db|os|shared)\/\w+((\.\w+)?\.test)?\.ts|shared\/types\.d\.ts)$/,
};

it("every file sits where its folder's layout allows", () => {
  const files = repoFiles(...Object.keys(LAYOUT));
  expect(files.length).toBeGreaterThan(0);
  expect(placementProblems(files, LAYOUT)).toEqual([]);
});
