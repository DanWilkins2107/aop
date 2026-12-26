// The build serves this module with every extension's name, overrides and pages, in config order.
declare module "virtual:aop-overrides" {
  import type { OverrideLayer, PageLayer } from "./types.js";

  const layers: readonly OverrideLayer[];
  export default layers;
  export const extensions: readonly string[];
  export const pages: readonly PageLayer[];
}
