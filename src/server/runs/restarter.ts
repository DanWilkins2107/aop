// Restarting `aop serve` from the UI, to apply edits to the config: notices them, checks they load, then
// asks the process that started this one to build and start a new server once this one has stopped.

import type { RestartView } from "../../shared/config/types.js";
import { type AopConfig, changedFiles, loadConfig } from "../config/config.js";
import { type ChangeFeed, EVERYTHING } from "../db/changes.js";
import { ConfigError, refused } from "../shared/errors.js";

const WATCH_INTERVAL_MS = 3_000;
/** Long enough for the request that asked to be answered, before the server closes its connections. */
const ANSWER_MS = 250;

/** The process that started this server and can start another. Only `aop serve` from a checkout has one. */
export interface Relauncher {
  /** What `config.yaml` lists now, as the next build will find it: its problems, and the prompt folders. */
  extensions(): { problems: string[]; prompts: AopConfig["extensionPrompts"] };
  /** Asks for a new server, with this agent limit, when this one exits. */
  relaunch(agentLimit: number | null): Promise<void>;
}

export interface RestarterOptions {
  /** The config `aop serve` loaded when it started. */
  config: AopConfig;
  changes: ChangeFeed;
  relauncher: Relauncher;
  agentLimit: () => number | null;
  watchIntervalMs?: number;
}

export class Restarter {
  private readonly options: RestarterOptions;
  /** Stops the server. Null until it has started. */
  private stop: (() => void) | null = null;
  private restarting = false;
  private seen = "";

  constructor(options: RestarterOptions) {
    this.options = options;
  }

  /** Begins telling open pages when the files change. `stop` closes the server cleanly and exits. */
  start(stop: () => void): void {
    this.stop = stop;
    setInterval(() => this.look(), this.options.watchIntervalMs ?? WATCH_INTERVAL_MS).unref();
  }

  view(): RestartView {
    return { can_restart: this.stop !== null, restarting: this.restarting, changed: changedFiles(this.options.config) };
  }

  /** Refused with every problem, and nothing stopped, if the files as they are now wouldn't load. */
  async restart(): Promise<RestartView> {
    const { stop } = this;
    if (stop === null) throw refused("AOP is still starting");
    if (this.restarting) return this.view();
    const { relauncher, agentLimit } = this.options;
    const { problems, prompts } = relauncher.extensions();
    if (problems.length > 0) throw new ConfigError(problems);
    loadConfig(undefined, prompts);
    this.restarting = true;
    try {
      await relauncher.relaunch(agentLimit());
    } catch (error) {
      this.restarting = false;
      throw error;
    }
    setTimeout(stop, ANSWER_MS);
    return this.view();
  }

  private look(): void {
    const changed = changedFiles(this.options.config).join("\n");
    if (changed === this.seen) return;
    this.seen = changed;
    this.options.changes.notify(EVERYTHING);
  }
}
