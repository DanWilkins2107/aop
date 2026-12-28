// Extensions import these as `@aop/web`. A declaration file, so type-checking an extension against
// it doesn't pull AOP's own sources in.
import type { ComponentType, ReactNode } from "react";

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

/** What AOP gives every extension's page. */
export interface ExtensionPageProps {
  /** Whether AOP was built with the extension of that name, whichever parts of AOP it adds to. */
  hasExtension: (name: string) => boolean;
  /** The home page's tabs, for a page that is one of them, with that tab's one action. */
  HomeTabs: ComponentType<{ action: ReactNode }>;
}

/** A page an extension adds, served at `/ext/<extension><path>`. */
export interface ExtensionPage {
  /** A React Router path starting with `/`, such as `/items/:id`. `/` is the extension's front page. */
  path: string;
  component: ComponentType<ExtensionPageProps>;
}

/** What an extension's `web/index.tsx` exports: its overrides by default, and any pages as `pages`. */
export interface WebEntry {
  default: readonly ExtensionOverride[];
  pages?: readonly ExtensionPage[];
}

/** One extension's override of one extendable ID. Layers stack in config order, the last on top. */
export interface OverrideLayer extends ExtensionOverride {
  extension: string;
}

/** A page, and the extension that adds it. */
export interface PageLayer extends ExtensionPage {
  extension: string;
}
