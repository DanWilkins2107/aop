// Validates one stage of a process file's pool: whose turn it is, its prompt and its commands.

import { z } from "zod";
import type { Turn } from "../../shared/nodes/types.js";
import { commandsSchema, type StageCommand, stageCommands } from "./stageCommands.js";
import { type ExtensionPrompts, stagePrompt } from "./stagePrompt.js";

export interface StageDef {
  turn: Turn;
  color?: string;
  /** A node on the stage no longer holds the nodes it blocks. */
  nonBlocking?: boolean;
  /** Absolute path. Present on agent stages. */
  prompt?: string;
  /** Run on a timer while a node is on the stage. Only human stages have any. */
  commands?: StageCommand[];
}

const stageSchema = z.strictObject({
  turn: z.enum(["agent", "human"]),
  prompt: z.string().min(1).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{3,8}$/, 'must be a hex colour such as "#5c7cfa"')
    .optional(),
  non_blocking: z.boolean().optional(),
  commands: commandsSchema.optional(),
});

export function zodProblems(prefix: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join(".");
    // Zod's own message for a bad key doesn't say what's wrong with it.
    const message = issue.code === "invalid_key" ? (issue.issues[0]?.message ?? issue.message) : issue.message;
    return `${prefix}${path ? `.${path}` : ""}: ${message}`;
  });
}

/** The stage `label` names, or null if it's malformed, and every problem in it. */
export function parseStage(
  label: string,
  raw: unknown,
  baseDir: string,
  extensions: ExtensionPrompts,
): { def: StageDef | null; problems: string[] } {
  const stage = stageSchema.safeParse(raw);
  if (!stage.success) return { def: null, problems: zodProblems(label, stage.error) };

  const { turn, color, non_blocking: nonBlocking, prompt: setting, commands } = stage.data;
  const def: StageDef = { turn };
  if (color !== undefined) def.color = color;
  if (nonBlocking !== undefined) def.nonBlocking = nonBlocking;
  if (turn === "human") {
    if (commands !== undefined) def.commands = stageCommands(commands, baseDir);
    return { def, problems: [] };
  }

  const problems: string[] = [];
  if (commands !== undefined) problems.push(`${label}: only a human stage can have commands, because an agent moves its own node on`);
  if (setting === undefined) {
    problems.push(`${label}: agent stage has no prompt`);
  } else {
    const prompt = stagePrompt(label, setting, baseDir, extensions);
    if (prompt.problem !== null) problems.push(prompt.problem);
    def.prompt = prompt.path;
  }
  return { def, problems };
}
