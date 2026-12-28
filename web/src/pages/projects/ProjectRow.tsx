import { Link } from "react-router-dom";
import type { ProjectRow as Project } from "../../../../src/shared/projects/types.js";
import { extendable } from "../../extendable/extendable.js";

/** One project on the home page, with a link to its settings. */
export const ProjectRow = extendable("aop.projects.ProjectRow", 1, function ProjectRow({ project }: { project: Project }) {
  return (
    <li className="project-row">
      <Link to={`/p/${project.id}`} className="project-card">
        <span className="project-name">{project.name}</span>
        {project.repo_path ? <span className="project-path">{project.repo_path}</span> : null}
      </Link>
      <Link to={`/p/${project.id}/settings`} className="quiet-link" aria-label={`Settings for ${project.name}`}>
        Settings
      </Link>
    </li>
  );
});
