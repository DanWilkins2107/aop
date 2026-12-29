import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { directives, toolCall, until, world } from "../../../test-shared/agents.js";
import { HEADLESS_AGENT_FLAGS, readableLines } from "./agentOutput.js";
import { CodexUsage } from "./codexOutput.js";

const TIMEOUT = { timeout: 120_000 };
const THREAD = "0199a213-81c0-7800-8aa1-bbab2a035a53";

const line = (event: Record<string, unknown>) => JSON.stringify(event);
const item = (when: "started" | "completed", details: Record<string, unknown>) => line({ type: `item.${when}`, item: { id: "item_1", ...details } });

describe("reading Codex's events", () => {
  it("takes the thread's ID and output tokens, and leaves context unknown", () => {
    const usage = new CodexUsage();
    expect(usage.write(`${line({ type: "thread.started", thread_id: "x; rm -rf ." })}\nnot json\n`)).toBe(false);
    expect(usage.write(`${line({ type: "thread.started", thread_id: THREAD })}\n`)).toBe(true);
    expect(usage.sessionId).toBe(THREAD);
    expect(usage.usage).toEqual({ context: null, output: null });

    // No newline after the last event.
    usage.write(line({ type: "turn.completed", usage: { input_tokens: 24_763, cached_input_tokens: 24_448, output_tokens: 122 } }));
    expect(usage.end()).toBe(true);
    expect(usage.usage).toEqual({ context: null, output: 122 });
  });

  it("turns events into readable lines: text, tool calls in brief and errors", () => {
    const lines = [
      "[aop] run r on node n",
      line({ type: "thread.started", thread_id: THREAD }),
      line({ type: "turn.started" }),
      item("completed", { type: "reasoning", text: "Hmm" }),
      item("completed", { type: "agent_message", text: "Looking.\n\nAt the code." }),
      item("started", { type: "command_execution", command: "npm test", aggregated_output: "", exit_code: null, status: "in_progress" }),
      item("completed", { type: "command_execution", command: "npm test", aggregated_output: "boom\n", exit_code: 1, status: "failed" }),
      item("completed", { type: "command_execution", command: "git push", aggregated_output: "", exit_code: null, status: "declined" }),
      item("completed", { type: "file_change", changes: [{ path: "a.ts", kind: "update" }, { path: "b.ts", kind: "add" }], status: "completed" }),
      item("started", { type: "mcp_tool_call", server: "aop", tool: "next", arguments: {}, status: "in_progress" }),
      item("completed", { type: "mcp_tool_call", server: "aop", tool: "next", error: { message: "refused" }, status: "failed" }),
      item("started", { type: "web_search", query: "" }),
      item("completed", { type: "web_search", query: "codex exec" }),
      item("completed", { type: "error", message: "odd" }),
      line({ type: "turn.failed", error: { message: "out of quota" } }),
    ];
    expect(readableLines(lines, "codex-json")).toEqual([
      "[aop] run r on node n",
      "Session started",
      "Looking.",
      "At the code.",
      "→ Shell: npm test",
      "✗ Exit 1: boom",
      "✗ Declined",
      "→ Edit: update a.ts, add b.ts",
      "→ aop.next",
      "✗ refused",
      "→ Search: codex exec",
      "✗ odd",
      "Ended: out of quota",
    ]);
  });
});

describe("runs with Codex", () => {
  const startOf = (file: string, runId: string) =>
    until(`run ${runId} to record its start`, () => {
      try {
        const record = JSON.parse(readFileSync(file, "utf8")) as { stdin: string; argv: string[]; env: Record<string, string> };
        return record.env["AOP_RUN_ID"] === runId ? record : null;
      } catch {
        return null;
      }
    });

  it("uses codex exec, and records output tokens and a readable tail", TIMEOUT, async () => {
    const w = await world({ codex: true });
    const node = await w.create(directives(`record ${w.file("r.json")}`, "say Fixed it.", toolCall("next", { outcome: "fixed" })));
    await w.atStage(node.id, "done");
    const [run] = await w.runsEnded(node.id);
    expect((await startOf(w.file("r.json"), run!.id)).argv).toEqual(HEADLESS_AGENT_FLAGS.codex.split(" "));
    await until("usage to be recorded", () => w.runs(node.id)[0]?.output_tokens === 77);
    expect(w.runs(node.id)[0]).toMatchObject({ output_format: "codex-json", context_tokens: null });
    const tail = await w.call<{ lines: string[] }>("GET", `/runs/${run!.id}/tail`);
    expect(tail.body.lines).toEqual(expect.arrayContaining(["Session started", "Fixed it."]));
  });

  it("carries on its session after a restart, with the prompt still on stdin", TIMEOUT, async () => {
    const w = await world({ codex: true });
    const file = w.file("start.json");
    const node = await w.create(directives(`record ${file}`, "hang"));
    await w.runStarted(node.id);
    const session = await until("the session to be recorded", () => w.runs(node.id)[0]?.session_id);

    await w.restartOrchestrator();
    const run = await w.runStarted(node.id, 2);
    const { argv, stdin } = await startOf(file, run.id);
    expect(argv).toEqual([...HEADLESS_AGENT_FLAGS.codex.split(" "), "resume", session, "-"]);
    expect(stdin).toContain("Carry on from where you left off");
  });
});
