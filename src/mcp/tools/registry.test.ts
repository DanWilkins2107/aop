import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUMAN_COMMANDS } from "../../cli/commands/registry.js";
import { REGISTRY } from "./registry.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const MCP = join(ROOT, "src", "mcp");

/** The source files below `src/mcp`, tests and their helpers aside, as paths from it with `/`. */
const sourceFiles = () =>
  readdirSync(MCP, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".ts"))
    .filter((file) => !/\.(test|helpers)\.ts$/.test(file));

/** Every tool an agent is designed to use. The server offers these and nothing else, though not all exist yet. */
const AGENT_TOOLS = [
  "context",
  "next",
  "ask",
  "fail",
  "message",
  "link",
  "search",
  "node_create",
  "node_edit",
  "edge_add",
  "edge_remove",
  "split_start",
  "split_finish",
];

describe("the MCP tools", () => {
  it("have unique snake_case names", () => {
    const names = REGISTRY.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });

  it("are each one file or folder in `tools/`, named as the tool, and nothing else is there", () => {
    const entries = sourceFiles()
      .filter((file) => file.startsWith("tools/"))
      .filter((file) => file !== "tools/registry.ts")
      .map((file) => file.split("/")[1]!.replace(/\.ts$/, ""));
    expect([...new Set(entries)].toSorted()).toEqual(REGISTRY.map((t) => t.name).toSorted());
  });

  it("are each one of the agent tools", () => {
    for (const { name } of REGISTRY) expect(AGENT_TOOLS, `${name} isn't an agent tool`).toContain(name);
  });

  it("never share a name with a human command", () => {
    const human = Object.keys(HUMAN_COMMANDS).map((command) => command.replaceAll(" ", "_"));
    for (const name of AGENT_TOOLS) expect(human, `${name} is a human command`).not.toContain(name);
  });
});
