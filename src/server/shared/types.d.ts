// Extensions import these as `@aop/server`. A declaration file, so type-checking an extension against
// it doesn't pull AOP's own sources in.

import type { Context } from "hono";

export type { Context };

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * One API route an extension adds, served at `/api/ext/<extension><path>`, behind the same guards as
 * AOP's own routes. Extensions can override it under its ID: `<extension>.api.<method> <path>`.
 */
export interface Route {
  method: Method;
  /** A Hono path starting with `/`, such as `/items/:id`. */
  path: string;
  /** Bump it when the request's or response's meaning changes: an override written against another version still loads, with a warning. */
  version: number;
  handler: (c: Context) => Response | Promise<Response>;
}

/** An extension's override of the route with `id`. It wraps `Original`, the layer below, by calling it, or replaces it by not. */
export interface RouteOverride {
  id: string;
  /** The route's version the override was written against. */
  version: number;
  handler: (c: Context, Original: Route) => Response | Promise<Response>;
}

/** What an extension's `server/index.ts` default-exports: routes to add, and overrides of routes already there. */
export type ServerLayers = readonly (Route | RouteOverride)[];

/** An agent about to start. */
export interface AgentLaunch {
  /** The new run's ID. */
  run_id: string;
  node_id: string;
  project_id: string;
  stage: string;
  /** Where the agent's output will go, as it arrives. */
  log_path: string;
  /** The run whose session this one would carry on, which only works with the tool and account that run had. Null for a new session. */
  resumes: string | null;
  /** The runs whose agents are going now, including any still stopping. */
  running: readonly string[];
}

/** How to start an agent. */
export interface AgentStart {
  /** Replaces `agent_session_command`. AOP adds its own flags, for the tool it names. */
  command?: string;
  /** Environment variables to add. AOP's own win. */
  env?: Record<string, string>;
}

/** Moves the agent's node to `failed`, with this reason. A retry starts a new session, not the old one. */
export interface AgentFailure {
  fail: string;
}

/** An extension's say in how agents run. Both functions are called often, and must answer straight away. */
export interface AgentPolicy {
  /** How to start an agent, null to leave its node queued and be asked again within seconds, or a failure not to start it. */
  start(launch: AgentLaunch): AgentStart | AgentFailure | null;
  /**
   * Why a running agent should stop for now, or null to let it carry on. Its node goes back in the
   * queue, and its session carries on once `start` lets it, unless this is a failure.
   */
  pause?(runId: string): string | AgentFailure | null;
}

/** Calls the local API through its normal middleware. Paths include /api. */
export interface ServerApi {
  ready(): boolean;
  fetch(path: string, init?: RequestInit): Promise<Response>;
}

/** An extension's whole `server/index.ts`. */
export interface ServerEntry {
  default: ServerLayers | ((api: ServerApi) => ServerLayers);
  agents?: AgentPolicy;
}
