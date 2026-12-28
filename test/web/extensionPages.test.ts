import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { extensionPages } from "../../web/src/extendable/extensionPages.js";
import type { ExtensionPageProps } from "../../web/src/extendable/types.js";

function Item(): ReactNode {
  return createElement("i", null, useParams()["id"]);
}

const Included = ({ hasExtension }: ExtensionPageProps) =>
  createElement("u", null, ["frames", "missing"].filter(hasExtension).join());

const Tab = ({ HomeTabs }: ExtensionPageProps) => createElement(HomeTabs, { action: "Add" });

const pages = extensionPages(
  [
    { extension: "gallery", path: "/", component: () => createElement("b", null, "front") },
    { extension: "gallery", path: "/items/:id", component: Item },
    { extension: "gallery", path: "/included", component: Included },
    { extension: "gallery", path: "/tab", component: Tab },
  ],
  ["gallery", "frames"],
  ({ action }) => createElement("nav", null, action),
);

const at = (url: string) =>
  renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [url] },
      createElement(
        Routes,
        null,
        ...pages.map(({ path, element }) => createElement(Route, { path, element })),
        createElement(Route, { path: "*", element: "missing" }),
      ),
    ),
  );

describe("extensionPages", () => {
  it("serves each page under its extension's name", () => {
    expect(at("/ext/gallery")).toBe("<b>front</b>");
    expect(at("/ext/gallery/items/7")).toBe("<i>7</i>");
    expect(at("/ext/other")).toBe("missing");
  });

  it("tells a page which other extensions are built in", () => {
    expect(at("/ext/gallery/included")).toBe("<u>frames</u>");
  });

  it("gives a page the home tabs", () => {
    expect(at("/ext/gallery/tab")).toBe("<nav>Add</nav>");
  });
});
