import { createElement, type ReactElement } from "react";
import { OverrideBoundary } from "./stackOverrides.js";
import type { PageLayer } from "./types.js";

/** Each extension page's route path and element. A page that throws shows a notice in its place. */
export function extensionPages(pages: readonly PageLayer[]): { path: string; element: ReactElement }[] {
  return pages.map(({ extension, path, component }) => {
    const route = `/ext/${extension}${path}`;
    const element = createElement(OverrideBoundary, {
      // So one page's failure doesn't carry over to the next.
      key: route,
      warning: `${extension}'s page ${route} failed:`,
      fallback: () => createElement("div", { className: "page" }, createElement("h1", null, `This page of ${extension} failed`)),
      children: createElement(component),
    });
    return { path: route, element };
  });
}
