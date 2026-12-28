import { useState } from "react";
import { ErrorNotice } from "../components/ErrorNotice.js";
import { HomeTabs } from "../components/HomeTabs.js";
import { AddProjectDialog } from "../components/AddProjectDialog.js";
import { api } from "../lib/api.js";
import { useLiveData } from "../lib/live.js";
import { extendable } from "../extendable/extendable.js";
import { ProjectRow } from "./projects/ProjectRow.js";

export const ProjectsPage = extendable("aop.page.Projects", 1, function ProjectsPage() {
  const { data: projects, error, reload } = useLiveData(() => api.projects(), "projects");
  const [adding, setAdding] = useState(false);
  const done = () => {
    setAdding(false);
    void reload();
  };

  return (
    <div className="page page-narrow">
      <HomeTabs
        action={
          <button type="button" onClick={() => setAdding(true)}>
            Add project
          </button>
        }
      />
      {error ? <ErrorNotice error={error} /> : null}
      {projects?.length === 0 ? (
        <div className="empty">
          <strong>No projects yet</strong>
          <p className="muted">Add one by giving it a name.</p>
        </div>
      ) : null}
      <ul className="project-list">
        {projects?.map((project) => (
          <ProjectRow key={project.id} project={project} />
        ))}
      </ul>
      {adding ? <AddProjectDialog onClose={() => setAdding(false)} onDone={done} /> : null}
    </div>
  );
});
