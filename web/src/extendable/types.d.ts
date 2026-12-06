// Extensions import these as `@aop/web`. A declaration file, so type-checking an extension against
// it doesn't pull AOP's own sources in.
import type { ComponentType } from "react";

/** What an override of `C` gets: `C`'s own props, plus `Original`, the layer below it. */
export type ExtendableProps<C> = C extends ComponentType<infer P> ? P & { Original: ComponentType<P> } : never;

/** A component that wraps `Original` by rendering it, or replaces it by not. */
export type Override<C> = ComponentType<ExtendableProps<C>>;

/** One override, as an extension's `web/index.tsx` default-exports a list of them. */
export interface ExtensionOverride {
  /** The extendable ID it overrides. */
  id: string;
  /** The ID's version the override was written against. */
  version: number;
  component: ComponentType<never>;
}

/** One extension's override of one extendable ID. Layers stack in config order, the last on top. */
export interface OverrideLayer extends ExtensionOverride {
  extension: string;
}
