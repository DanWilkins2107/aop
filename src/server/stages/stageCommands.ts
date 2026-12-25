// The commands a human stage runs on a timer while a node is on it: a stage's `commands:` in a process file.

import { z } from "zod";

export interface StageCommand {
  name: string;
  /** What it's for, shown on the node page. */
  description?: string;
  /** A shell command, as the user wrote it. */
  run: string;
  /** Where it runs: the process file's folder, so it can name a script beside that file. Absolute. */
  cwd: string;
  everyMs: number;
  timeoutMs: number;
}

const NAME = /^[a-z][a-z0-9_-]{0,49}$/i;

export const commandsSchema = z.record(
  z.string().regex(NAME, "a command's name must be letters, digits, - and _, starting with a letter, up to 50 long"),
  z.strictObject({
    description: z.string().trim().min(1).max(500).optional(),
    run: z.string().trim().min(1),
    every_minutes: z.number().positive().max(1440).default(5),
    timeout_seconds: z.number().positive().max(3600),
  }),
);

export function stageCommands(raw: z.infer<typeof commandsSchema>, cwd: string): StageCommand[] {
  return Object.entries(raw).map(([name, command]) => ({
    name,
    ...(command.description === undefined ? {} : { description: command.description }),
    run: command.run,
    cwd,
    everyMs: command.every_minutes * 60_000,
    timeoutMs: command.timeout_seconds * 1000,
  }));
}
