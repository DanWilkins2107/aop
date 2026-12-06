import type { AopTool } from "../shared/types.js";

/** One extension's built `mcp` entry, imported. */
export interface LoadedExtension {
  name: string;
  /** What the entry default-exports, unchecked. */
  exported: unknown;
}

/** AOP's tools with the extensions' added and stacked on, or why they can't be. */
export interface ExtendedTools {
  tools: AopTool[];
  /** Each refuses the whole set: AOP won't serve. */
  problems: string[];
  /** Such as an override written against another version of its tool. */
  warnings: string[];
  /** What each extension adds and overrides, for the log. */
  notes: string[];
}
