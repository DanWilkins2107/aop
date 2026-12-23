// The build serves this module with every extension's overrides and pages, in config order.
declare module "virtual:aop-overrides" {
  import type { OverrideLayer, PageLayer } from "./types.js";

  const layers: readonly OverrideLayer[];
  export default layers;
  export const pages: readonly PageLayer[];
}
