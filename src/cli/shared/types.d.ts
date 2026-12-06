// Extensions import these as `@aop/cli`. A declaration file, so type-checking an extension against
// it doesn't pull AOP's own sources in.

/** What a run of the CLI reads and writes, instead of the process's own. */
export interface CliIo {
  argv: string[];
  env: NodeJS.ProcessEnv;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  /** Called once, with the exit code, when the command has finished. */
  exit: (code: number) => void;
  /** Where relative paths start. The process's own working directory if left out. */
  cwd?: string;
}

/** One run: its environment, and where it prints. */
export interface Ctx {
  env: NodeJS.ProcessEnv;
  io: CliIo;
  log: (text: string) => void;
  /** Prints `value` as JSON, for `--json`. */
  json: (value: unknown) => void;
}

/** How a command is used, one line per form. The help and the command's own usage errors both show it. */
export type Usage = readonly string[];

/**
 * One `aop` command: its name, its usage, and what it does with the arguments after its name.
 * Extensions can override it under its ID: `aop.cli.<name>` for AOP's own, `<extension>.cli.<name>`
 * for one an extension adds.
 */
export interface Command {
  name: string;
  /** Bump it when the arguments' or output's meaning changes: an override written against another version still loads, with a warning. */
  version: number;
  usage: Usage;
  /** What `--help` prints under the usage, if there's more to say. */
  help?: string;
  /** Runs the command, and gives its exit code when it isn't 0. */
  run: (c: Ctx, argv: string[]) => Promise<number | void>;
}

/** An extension's override of the command with `id`. It wraps `Original`, the layer below, by running it, or replaces it by not. */
export interface CommandOverride {
  id: string;
  /** The command's version the override was written against. */
  version: number;
  /** Replaces the usage below, if given. */
  usage?: Usage;
  /** Replaces the help below, if given. */
  help?: string;
  run: (c: Ctx, argv: string[], Original: Command) => Promise<number | void>;
}

/** What an extension's `cli/index.ts` default-exports: commands to add, and overrides of commands already there. */
export type CliLayers = readonly (Command | CommandOverride)[];
