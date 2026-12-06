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
