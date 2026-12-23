import type { ExtensionView } from "../../../src/shared/extensions/types.js";
import { ErrorNotice } from "../components/ErrorNotice.js";
import { HomeTabs } from "../components/HomeTabs.js";
import { ProblemBanner } from "../components/ProblemBanner.js";
import { extendable } from "../extendable/extendable.js";
import { api } from "../lib/api.js";
import { useLiveData } from "../lib/live.js";

function Extension({ extension: { name, description, url, installed } }: { extension: ExtensionView }) {
  return (
    <li className="extension-row">
      <div className="extension-head">
        <span className="project-name">{name}</span>
        <span className="muted">{installed ? "Installed" : "Not installed"}</span>
      </div>
      {description ? <p className="extension-about">{description}</p> : null}
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="extension-link">
          {url}
        </a>
      ) : null}
      {installed ? <div className="project-path">{installed.path}</div> : null}
      {installed && installed.entries.length > 0 ? <div className="project-path">Adds to: {installed.entries.join(", ")}</div> : null}
      {installed?.problem ? <ProblemBanner title={`${name} isn't built`} problems={[installed.problem]} /> : null}
    </li>
  );
}

/** The extensions AOP knows of and the ones installed, with where each one is. */
export const ExtensionsPage = extendable("aop.page.Extensions", 1, function ExtensionsPage() {
  // Nothing on the board changes it, so it only loads again when the window regains focus.
  const { data: extensions, error } = useLiveData(() => api.extensions(), "extensions", { affects: () => false });
  return (
    <div className="page page-narrow">
      <HomeTabs action={null} />
      {error ? <ErrorNotice error={error} /> : null}
      <ul className="project-list">
        {extensions?.map((extension) => (
          <Extension key={extension.installed?.path ?? extension.name} extension={extension} />
        ))}
      </ul>
    </div>
  );
});
