import type { Command } from "./types.js";

export type { CliIo, CliLayers, Command, CommandOverride, Ctx, Usage } from "./types.js";

/** A command as the CLI lists it: its ID, and the extension that added it, if one did. */
export interface ListedCommand extends Command {
  id: string;
  extension?: string;
}
