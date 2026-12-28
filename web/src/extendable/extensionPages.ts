import { createElement, type ReactElement } from "react";
import { OverrideBoundary } from "./stackOverrides.js";
import type { ExtensionPageProps, PageLayer } from "./types.js";

/**
 * Each extension page's route path and element, given the names of all the extensions built in and
 * the home page's tabs. A page that throws shows a notice in its place.
 */
export function extensionPages(pages: readonly PageLayer[], extensions: readonly string[], HomeTabs: ExtensionPageProps["HomeTabs"]): { path: string; element: ReactElement }[] {
  const hasExtension = (name: string) => extensions.includes(name);
  return pages.map(({ extension, path, component }) => {
    const route = `/ext/${extension}${path}`;
    const element = createElement(OverrideBoundary, {
      // So one page's failure doesn't carry over to the next.
      key: route,
      warning: `${extension}'s page ${route} failed:`,
      fallback: () => createElement("div", { className: "page" }, createElement("h1", null, `This page of ${extension} failed`)),
      children: createElement(component, { hasExtension, HomeTabs }),
    });
    return { path: route, element };
  });
}
