// What `codex exec --json` writes: one event per line, for the thread, its turn and each item in it.

import { CodexContext } from "./codexContext.js";
import { clip, clippedLines, count, EventReader, isObject, type Json, type Usage } from "./agentEvents.js";

/** Exec reports thread output at completion. The session log supplies live context. */
export class CodexUsage extends EventReader {
  private context: number | null = null;

  constructor(private readonly log = new CodexContext()) {
    super();
  }

  refresh(): boolean {
    if (this.sessionId === null) return false;
    const context = this.log.read(this.sessionId);
    if (context === null || context === this.context) return false;
    this.context = context;
    return true;
  }

  private output: number | null = null;

  get usage(): Usage {
    return { context: this.context, output: this.output };
  }

  protected read(event: Json): boolean {
    if (event["type"] === "thread.started") return this.startSession(event["thread_id"]);
    if (event["type"] !== "turn.completed" || !isObject(event["usage"])) return false;
    this.output = count(event["usage"]["output_tokens"]);
    return true;
  }
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const messageOf = (value: unknown): string => (isObject(value) ? text(value["message"]) : "");

function fileChanges(item: Json): string {
  const changes = Array.isArray(item["changes"]) ? item["changes"].filter(isObject) : [];
  return changes.map((change) => `${text(change["kind"])} ${text(change["path"])}`).join(", ");
}

/** What an item does, for those that are a tool call. */
function toolBrief(item: Json): string | null {
  switch (item["type"]) {
    case "command_execution":
      return `Shell: ${clip(text(item["command"]), 160)}`;
    case "mcp_tool_call":
      return `${text(item["server"])}.${text(item["tool"])}`;
    case "collab_tool_call":
      return `Subagent: ${text(item["tool"])}`;
    case "file_change":
      return `Edit: ${clip(fileChanges(item), 160)}`;
    case "web_search":
      return `Search: ${clip(text(item["query"]), 160)}`;
    default:
      return null;
  }
}

/** Why a tool call failed, or null if it didn't. */
function failure(item: Json): string | null {
  if (item["status"] === "declined") return "Declined";
  if (item["status"] !== "failed") return null;
  if (item["type"] === "command_execution") return `Exit ${String(item["exit_code"] ?? "unknown")}: ${text(item["aggregated_output"])}`;
  return messageOf(item["error"]) || "Failed";
}

/** Items Codex may report only once they're done, or whose start doesn't yet say what they do. */
const BRIEF_WHEN_DONE = new Set<unknown>(["file_change", "web_search"]);

function completedItem(item: Json): string[] {
  if (item["type"] === "agent_message") return clippedLines(text(item["text"]));
  if (item["type"] === "error") return [`✗ ${clip(messageOf(item), 200)}`];
  const brief = BRIEF_WHEN_DONE.has(item["type"]) ? toolBrief(item) : null;
  const failed = failure(item);
  return [...(brief === null ? [] : [`→ ${brief}`]), ...(failed === null ? [] : [`✗ ${clip(failed, 200)}`])];
}

/** One Codex event as lines a person can read, or none for events that are only noise. */
export function readableCodexEvent(event: Json): string[] {
  const item = isObject(event["item"]) ? event["item"] : {};
  switch (event["type"]) {
    case "thread.started":
      return ["Session started"];
    case "item.started": {
      const brief = BRIEF_WHEN_DONE.has(item["type"]) ? null : toolBrief(item);
      return brief === null ? [] : [`→ ${brief}`];
    }
    case "item.completed":
      return completedItem(item);
    case "turn.failed":
      return [`Ended: ${clip(messageOf(event["error"]) || "error", 200)}`];
    case "error":
      return [`✗ ${clip(messageOf(event), 200)}`];
    default:
      return [];
  }
}
