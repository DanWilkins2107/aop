import { Component, createElement, type ComponentType, type FunctionComponent, type ReactNode } from "react";
import type { OverrideLayer } from "./types.js";

/**
 * Stacks the layers for `id` on `Base`, bottom to top, each one's `Original` being the layer
 * below. Each layer is made once, so the result keeps one identity for the page's life.
 */
export function stackOverrides<P extends object>(
  id: string,
  version: number,
  Base: FunctionComponent<P>,
  layers: readonly OverrideLayer[],
): FunctionComponent<P> {
  let below = Base;
  for (const layer of layers) {
    if (layer.id !== id) continue;
    if (layer.version !== version) {
      console.warn(`${layer.extension} overrides ${id} v${layer.version}, but AOP's ${id} is v${version}.`);
    }
    below = layered(id, layer, below);
  }
  return below;
}

function layered<P extends object>(id: string, layer: OverrideLayer, Original: FunctionComponent<P>): FunctionComponent<P> {
  const Override = layer.component as ComponentType<P & { Original: ComponentType<P> }>;
  function Layer(props: P) {
    return createElement(OverrideBoundary, {
      id,
      extension: layer.extension,
      fallback: () => createElement(Original, props),
      children: createElement(Override, { ...props, Original }),
    });
  }
  Layer.displayName = `${id} (${layer.extension})`;
  return Layer;
}

interface BoundaryProps {
  id: string;
  extension: string;
  /** The layer below, shown once the override throws. */
  fallback: () => ReactNode;
  children: ReactNode;
}

/** Shows the layer below when an override throws, so a broken extension can't take the page down. */
export class OverrideBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    console.warn(`${this.props.extension}'s override of ${this.props.id} failed, so it's skipped:`, error);
  }

  override render() {
    return this.state.failed ? this.props.fallback() : this.props.children;
  }
}
