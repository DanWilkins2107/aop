import { closeSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { count, isObject, parseEvent, SESSION_ID } from "./agentEvents.js";

// Codex stores the rollout under the local creation date encoded in its UUIDv7 thread ID.
// A resume appends to that same file, even on a later day.
function rollout(home: string, thread: string): string | undefined {
  if (!SESSION_ID.test(thread) || thread[14] !== "7") return;
  const date = new Date(Number.parseInt(thread.slice(0, 13).replace("-", ""), 16));
  const pad = (n: number) => String(n).padStart(2, "0");
  const dir = join(home, "sessions", String(date.getFullYear()), pad(date.getMonth() + 1), pad(date.getDate()));
  const file = readdirSync(dir).find((name) => name.startsWith("rollout-") && name.endsWith(`-${thread}.jsonl`));
  return file && join(dir, file);
}

function tokenCount(line: string) {
  if (!line.includes('"token_count"')) return;
  const event = parseEvent(line);
  if (event?.["type"] !== "event_msg") return;
  const payload = event["payload"];
  if (!isObject(payload) || payload["type"] !== "token_count") return;
  const info = payload["info"];
  if (!isObject(info)) return;
  return usageOf(info, Date.parse(String(event["timestamp"])));
}

function usageOf(info: Record<string, unknown>, time: number) {
  const last = info["last_token_usage"];
  const total = info["total_token_usage"];
  if (!isObject(last) || !isObject(total)) return;
  // Input already includes cache hits. After compaction Codex puts its estimate in total alone.
  const context = count(last["input_tokens"]) || (last["input_tokens"] === 0 && count(last["total_tokens"]));
  if (context) return { context, time, total: count(total["total_tokens"]) };
}

// Bound work on the server thread even for long sessions with large tool results.
const MAX_BYTES = 256 * 1024;

export class CodexContext {
  private file?: string;
  private readonly started = Date.now();
  private offset = 0;
  private previous?: ReturnType<typeof tokenCount>;

  constructor(private readonly home = process.env["CODEX_HOME"] || join(homedir(), ".codex"), private readonly resume: string | null = null) {
    // Snapshot before spawning. Rate-limit events can repeat the interrupted turn's usage.
    if (resume !== null) this.previous = this.latest(resume);
  }

  read(thread: string): number | null {
    if (this.resume !== null && this.resume !== thread) return null;
    const current = this.latest(thread);
    if (!current || !Number.isFinite(current.time) || current.time < this.started) return null;
    if (current.total === this.previous?.total && current.context === this.previous.context) return null;
    return current.context;
  }

  private latest(thread: string) {
    try {
      this.file ??= rollout(this.home, thread);
      if (!this.file) return;
      const fd = openSync(this.file, "r");
      try {
        return this.tail(fd);
      } finally {
        closeSync(fd);
      }
    } catch {
      // Session logging may be disabled, delayed or inaccessible.
    }
  }

  private tail(fd: number) {
    const size = fstatSync(fd).size;
    const start = Math.max(this.offset, size - MAX_BYTES);
    if (size <= start) return;
    const buffer = Buffer.alloc(size - start);
    const bytes = readSync(fd, buffer, 0, buffer.length, start);
    const end = buffer.subarray(0, bytes).lastIndexOf(10);
    if (end < 0) return;
    this.offset = start + end + 1;
    for (const line of buffer.toString("utf8", 0, end).split("\n").reverse()) {
      const usage = tokenCount(line);
      if (usage) return usage;
    }
  }
}
