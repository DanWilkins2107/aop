import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { MessageRow } from "../../shared/nodes/types.js";
import { apiPaths } from "../../shared/http/apiPaths.js";
import { ApiFailure } from "../shared/ApiFailure.js";
import type { McpExtension, ToolDefinition, ToolOverride } from "../shared/types.js";
import { mcpHarness } from "../test-shared/mcpHarness.helpers.js";
import { resultText } from "../test-shared/resultText.helpers.js";
import { REGISTRY } from "../tools/registry.js";
import { extensionTools } from "./extensionTools.js";

const ext = (name: string, exported: McpExtension) => ({ name, exported });
const named = (name: string) => ({ ...hello, name });

const hello: ToolDefinition<{ name: z.ZodString }> = {
  name: "greeter_hello",
  description: "Greets someone.",
  input: { name: z.string().describe("Who to greet.") },
  run: ({ name }) => Promise.resolve(`Hello ${name}`),
};

/** An override of `context` that brackets what the layer below returns with `tag`. */
const bracket = (tag: string, version = 1): ToolOverride => ({
  tool: "context",
  version,
  run: async (args, api, original) => `${tag}(${resultTextOf(await original(args, api))})`,
});
const resultTextOf = (result: Awaited<ReturnType<ToolDefinition["run"]>>) => (typeof result === "string" ? result : resultText(result));

/** The extended tools, failing the test on any problem. */
function applied(...extensions: { name: string; exported: unknown }[]) {
  const { tools, problems } = extensionTools(REGISTRY, extensions);
  expect(problems).toEqual([]);
  return tools;
}

describe("extensionTools", () => {
  it("adds an extension's tools after AOP's, for agents to call", async () => {
    const m = await mcpHarness({}, applied(ext("greeter", { tools: [hello] })));
    expect((await m.tools()).map((t) => t.name)).toEqual([...REGISTRY.map((t) => t.name), "greeter_hello"]);
    expect((await m.listed("greeter_hello")).required).toEqual(["name"]);
    expect(await m.text("greeter_hello", { name: "Ada" })).toBe("Hello Ada");
  });

  it("gives an extension's write tool a run_id, and sends its calls as from that run", async () => {
    const post: ToolDefinition<{ node_id: z.ZodString }> = {
      name: "greeter_post",
      description: "Posts hello.",
      writes: true,
      input: { node_id: z.string() },
      run: async ({ node_id }, api) => {
        await api.json("POST", apiPaths.nodeAction(node_id, "messages"), { body: "hello", author: "agent" });
        return "posted";
      },
    };
    const m = await mcpHarness({}, applied(ext("greeter", { tools: [post] })));
    const node = await m.create("dev");
    expect((await m.listed("greeter_post")).required).toEqual(["node_id", "run_id"]);
    expect(await m.text("greeter_post", { node_id: node.id, run_id: await m.run(node.id) })).toBe("posted");
    expect((await m.call<MessageRow[]>("GET", `/api/nodes/${node.id}/messages`)).body.map((msg) => msg.body)).toEqual(["hello"]);
    const ended = await m.tool("greeter_post", { node_id: node.id, run_id: "no-such-run" });
    expect(ended.isError).toBe(true);
  });

  it("refuses a tool not named after its extension, or one that's already taken", () => {
    const { problems } = extensionTools(REGISTRY, [
      ext("greeter", { tools: [named("hello"), named("next"), named("greeter__x"), named("greeter_hello")] }),
      ext("pr-gallery", { tools: [named("pr_gallery_upload"), named("pr_gallery_upload")] }),
      ext("greeter-two", { tools: [named("greeter_hello")] }),
    ]);
    expect(problems).toEqual([
      'Extension "greeter": tool hello must start with greeter_',
      'Extension "greeter": tool next must start with greeter_',
      'Extension "greeter": tool greeter__x must be snake_case: lowercase letters and digits, joined by single underscores',
      'Extension "pr-gallery": tool pr_gallery_upload is already the "pr-gallery" extension\'s',
      'Extension "greeter-two": tool greeter_hello must start with greeter_two_',
    ]);
  });

  it("refuses two extensions adding the same tool", () => {
    const { problems } = extensionTools(REGISTRY, [ext("a", { tools: [{ ...hello, name: "a_b_c" }] }), ext("a-b", { tools: [{ ...hello, name: "a_b_c" }] })]);
    expect(problems).toEqual(['Extension "a-b": tool a_b_c is already the "a" extension\'s']);
  });

  it("refuses an export that isn't tools and overrides", () => {
    const { problems } = extensionTools(REGISTRY, [
      { name: "none", exported: undefined },
      { name: "list", exported: [hello] },
      { name: "extra", exported: { tools: [], commands: [] } },
      { name: "bad", exported: { tools: [{ ...hello, input: { name: "string" } }] } },
    ]);
    expect(problems.join("\n")).toMatch(/"none": mcp\/index.ts has no default export/);
    expect(problems.join("\n")).toMatch(/"list": mcp\/index.ts: default export:/);
    expect(problems.join("\n")).toMatch(/"extra": .*commands/);
    expect(problems.join("\n")).toMatch(/"bad": mcp\/index.ts: tools.0.input: must map each argument to a zod schema/);
  });

  it("stacks overrides of one tool in config order, each wrapping the layer below", async () => {
    const m = await mcpHarness({}, applied(ext("a", { overrides: [bracket("A")] }), ext("b", { overrides: [bracket("B")] })));
    const node = await m.create("dev");
    const text = await m.text("context", { node_id: node.id });
    expect(text).toMatch(/^B\(A\(# /);
    expect(text).toContain(node.id);
  });

  it("keeps the tool's name, description and input, so agents call it as before", async () => {
    const plain = await mcpHarness();
    const m = await mcpHarness({}, applied(ext("a", { overrides: [bracket("A")] })));
    expect(await m.listed("context")).toEqual(await plain.listed("context"));
  });

  it("lets an override replace the tool by not calling the original", async () => {
    const replace: ToolOverride = { tool: "search", version: 1, run: () => Promise.resolve("nothing here") };
    const m = await mcpHarness({}, applied(ext("a", { overrides: [replace] })));
    const node = await m.create("dev");
    expect(await m.text("search", { node_id: node.id, query: "anything" })).toBe("nothing here");
  });

  it("refuses an override of a tool AOP doesn't have, extensions' own included", () => {
    const { problems } = extensionTools(REGISTRY, [ext("greeter", { tools: [hello], overrides: [{ ...bracket("A"), tool: "greeter_hello" }, { ...bracket("A"), tool: "nope" }] })]);
    expect(problems).toEqual([
      'Extension "greeter": overrides greeter_hello, which isn\'t one of AOP\'s tools',
      'Extension "greeter": overrides nope, which isn\'t one of AOP\'s tools',
    ]);
  });

  it("warns, and still applies, an override written against another version", () => {
    const { tools, warnings, problems } = extensionTools(REGISTRY, [ext("a", { overrides: [bracket("A", 2)] })]);
    expect(problems).toEqual([]);
    expect(warnings).toEqual(['The "a" extension overrides context v2, but AOP\'s context is v1.']);
    expect(tools.find((t) => t.name === "context")).not.toBe(REGISTRY.find((t) => t.name === "context"));
  });

  it("names the extension when its code throws, and passes the API's refusals through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: ToolDefinition = { ...hello, name: "greeter_broken", input: {}, run: () => Promise.reject(new Error("boom")) };
    const refusing: ToolOverride = { tool: "search", version: 1, run: () => Promise.reject(new ApiFailure("Refused by the API")) };
    const m = await mcpHarness({}, applied(ext("greeter", { tools: [broken], overrides: [refusing] })));
    const failed = await m.tool("greeter_broken");
    expect(failed.isError).toBe(true);
    expect(resultText(failed)).toBe('greeter_broken, from the "greeter" extension, failed: boom');
    const node = await m.create("dev");
    expect(resultText(await m.tool("search", { node_id: node.id, query: "x" }))).toBe("Refused by the API");
  });
});
