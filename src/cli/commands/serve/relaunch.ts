// How a server asks the `aop serve` that built it for a restart: a message, sent before the server stops.

import { join } from "node:path";
import type { Relauncher } from "../../../server/runs/restarter.js";
import { aopHome } from "../../../server/shared/paths.js";
import { ENTRIES, readExtensions } from "./extensions.js";

/** Set in the server's process, so it serves instead of building again. */
export const SELF_BUILT_ENV = "AOP_SELF_BUILT";

interface RestartMessage {
  type: "aop_restart";
  /** What the UI had set it to, or null for no limit. */
  agentLimit: number | null;
}

/** The restart `message` asks for, or null if it's anything else. */
export function readRestart(message: unknown): RestartMessage | null {
  if (typeof message !== "object" || message === null || !("type" in message) || !("agentLimit" in message)) return null;
  const { type, agentLimit } = message;
  return type === "aop_restart" && (agentLimit === null || typeof agentLimit === "number") ? { type, agentLimit } : null;
}

/** `aop serve`'s arguments, with this agent limit in place of any they had. */
export function withAgentLimit(argv: string[], limit: number | null): string[] {
  const kept = argv.filter((arg, index) => arg !== "--agents" && !arg.startsWith("--agents=") && argv[index - 1] !== "--agents");
  return limit === null ? kept : [...kept, `--agents=${limit}`];
}

/** This server's way to restart, or undefined if nothing is there to start another. */
export function relauncherFor(server: Pick<NodeJS.Process, "env" | "send">): Relauncher | undefined {
  if (server.env[SELF_BUILT_ENV] === undefined || server.send === undefined) return undefined;
  return {
    extensions() {
      const listed = readExtensions(aopHome(server.env));
      if (!listed.ok) return { problems: listed.problems, prompts: new Map() };
      const withPrompts = listed.extensions.filter(({ entries }) => entries.includes("prompts"));
      return { problems: [], prompts: new Map(withPrompts.map(({ name, path }) => [name, join(path, ENTRIES.prompts)])) };
    },
    relaunch: (agentLimit) =>
      new Promise((resolve, reject) => {
        const message: RestartMessage = { type: "aop_restart", agentLimit };
        server.send?.(message, undefined, undefined, (error) => {
          if (error === null) resolve();
          else reject(error);
        });
      }),
  };
}
