// What reading any agent tool's JSON events takes, whichever tool wrote them.

export interface Usage {
  /** The context size of the latest main-conversation turn: input plus cache-read and cache-creation tokens. */
  context: number | null;
  output: number | null;
}

export type Json = Record<string, unknown>;

/** A session ID goes in a command line, and comes from the agent's output, so it must be a UUID and nothing else. */
export const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
export const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

export function parseEvent(line: string): Json | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return isObject(value) && typeof value["type"] === "string" ? value : null;
  } catch {
    return null;
  }
}

const MAX_LINE = 400;

export function clip(text: string, length = MAX_LINE): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

/** Text an agent wrote, as clipped lines with the blank ones left out. */
export const clippedLines = (text: string): string[] =>
  text.split(/\r?\n/).filter((part) => part.trim() !== "").map((part) => clip(part));

/** Reads a tool's events as its output arrives, keeping the run's token usage and its session's ID. */
export abstract class EventReader {
  private pending = "";
  sessionId: string | null = null;

  abstract get usage(): Usage;

  /** Takes in one event. Returns true when the usage or the session changed. */
  protected abstract read(event: Json): boolean;

  /** Feeds output in. Returns true when the usage or the session changed. */
  write(chunk: string): boolean {
    this.pending += chunk;
    const lines = this.pending.split("\n");
    this.pending = lines.pop() ?? "";
    let changed = false;
    for (const line of lines) changed = this.readLine(line) || changed;
    return changed;
  }

  /** Reads whatever is left once output has ended. */
  end(): boolean {
    const rest = this.pending;
    this.pending = "";
    return this.readLine(rest);
  }

  protected startSession(id: unknown): boolean {
    if (typeof id !== "string" || !SESSION_ID.test(id)) return false;
    this.sessionId = id;
    return true;
  }

  private readLine(line: string): boolean {
    const event = parseEvent(line);
    return event !== null && this.read(event);
  }
}
