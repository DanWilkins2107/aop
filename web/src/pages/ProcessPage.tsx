import { Link, useSearchParams } from "react-router-dom";
import type { ConfigFileView } from "../../../src/shared/config/types.js";
import type { ProjectRow } from "../../../src/shared/projects/types.js";
import type { ProcessView, StagesView } from "../../../src/shared/stages/types.js";
import { GLOBAL_STAGES } from "../lib/globalStages.js";
import { ProblemBanner } from "../components/ProblemBanner.js";
import { FileEditor } from "../components/FileEditor.js";
import { PipelineGraph } from "../components/PipelineGraph.js";
import { SubPage } from "../components/SubPage.js";
import { api } from "../lib/api.js";
import { humanize } from "../lib/format.js";
import { useLiveData } from "../lib/live.js";
import { extendable } from "../extendable/extendable.js";

const globalStageNames = GLOBAL_STAGES.map((stage) => humanize(stage)).join(", ");

type ProcessData = ProcessView & { projects: ProjectRow[]; files: ConfigFileView[] };

interface SectionProps {
  data: ProcessData;
  reload: () => Promise<void>;
}

function TypeList({ process, marksEntry = true }: { process: StagesView; marksEntry?: boolean }) {
  return (
    <ul className="process-list">
      {process.types.map((type) => (
        <li key={type.name} className="process-type">
          <h2>{humanize(type.name)}</h2>
          <p className="setting-about">
            Starts at {humanize(type.start)}
            {marksEntry && type.name === process.start ? ". New nodes enter this type" : ""}.
          </p>
          <PipelineGraph type={type} types={process.types} />
        </li>
      ))}
    </ul>
  );
}

/** A process file and its agent stages' prompts, each with an editor, closed until wanted. */
function ProcessFiles({ files, stagesPath, reload }: { files: ConfigFileView[]; stagesPath: string | null; reload: () => Promise<void> }) {
  const stages = files.find((file) => file.kind === "stages" && file.path === stagesPath);
  if (!stages) return null;
  const prompts = files.filter((file) => file.kind === "prompt" && file.stages_path === stagesPath);
  return (
    <details className="process-files">
      <summary>Files</summary>
      <FileEditor file={stages} title="Process file" reload={reload} />
      {prompts.map((prompt) => (
        <FileEditor key={prompt.path} file={prompt} title="Prompt" reload={reload} />
      ))}
    </details>
  );
}

function GlobalTypes({ process }: { process: StagesView | null }) {
  if (!process || process.types.length === 0) return <p className="muted">Nothing to draw until stages.yaml can be read.</p>;
  return <TypeList process={process} />;
}

function GlobalProcess({ data, reload }: SectionProps) {
  return (
    <section aria-label="Global process">
      <p className="settings-note">
        {data.project_processes.length > 0
          ? "Every project follows this, except those with a process of their own."
          : "Every project follows this."}
      </p>
      <GlobalTypes process={data.process} />
      {data.stages_path ? (
        <ProcessFiles files={data.files} stagesPath={data.stages_path} reload={reload} />
      ) : (
        <p className="settings-note">Name the process file with "stages" in config.yaml, from AOP settings.</p>
      )}
    </section>
  );
}

function ProjectProcess({ data, reload, projectId }: SectionProps & { projectId: string }) {
  const project = data.projects.find((p) => p.id === projectId);
  const own = data.project_processes.find((p) => p.project_id === projectId);
  if (!project && !own) return <p className="muted">This project no longer exists.</p>;
  const name = project ? <Link to={`/p/${project.id}`}>{project.name}</Link> : <>Project {projectId} (not found)</>;
  return (
    <section aria-label={`Process for ${project?.name ?? projectId}`}>
      {own ? (
        <>
          <p className="settings-note">{name} follows its own process, instead of the global one.</p>
          <TypeList process={own.process} />
          <ProcessFiles files={data.files} stagesPath={own.stages_path} reload={reload} />
        </>
      ) : (
        <>
          <p className="settings-note">
            {name} follows the global process. <Link to="/process">Edit it under Global</Link>.
          </p>
          <GlobalTypes process={data.process} />
        </>
      )}
    </section>
  );
}

function ImprovementProcess({ data, reload }: SectionProps) {
  if (!data.improvement_process) return <p className="muted">There is no improvement pipeline to show.</p>;
  return (
    <section aria-label="Improvement pipeline">
      <p className="settings-note">How improvements to your skills and stage prompts move.</p>
      {data.improvement_notes.map((note) => (
        <p key={note} className="banner banner-danger" role="note">
          {note}
        </p>
      ))}
      <TypeList process={data.improvement_process} marksEntry={false} />
      <ProcessFiles files={data.files} stagesPath={data.improvement_stages_path} reload={reload} />
    </section>
  );
}

const GLOBAL = "";
const IMPROVEMENTS = "view=improvements";
const projectQuery = (id: string) => new URLSearchParams({ project: id }).toString();

/** Chooses whose process to show. Each option's value is the page's query string for it. */
function ProcessPicker({ data, projectId, query, onPick }: { data: ProcessData; projectId: string | null; query: string; onPick: (query: string) => void }) {
  const ids = new Set([...data.projects.map((p) => p.id), ...data.project_processes.map((own) => own.project_id)]);
  // So that a link to a project that has gone doesn't show another option as chosen.
  if (projectId !== null) ids.add(projectId);
  const nameOf = (id: string) => data.projects.find((p) => p.id === id)?.name ?? `${id} (not found)`;
  return (
    <select className="process-picker" value={query} onChange={(e) => onPick(e.target.value)} aria-label="Process to show">
      <option value={GLOBAL}>Global</option>
      {ids.size > 0 ? (
        <optgroup label="Projects">
          {[...ids].map((id) => (
            <option key={id} value={projectQuery(id)}>
              {nameOf(id)}
            </option>
          ))}
        </optgroup>
      ) : null}
      {data.improvement_process || query === IMPROVEMENTS ? <option value={IMPROVEMENTS}>Improvements</option> : null}
    </select>
  );
}

function ChosenProcess({ projectId, query, ...section }: SectionProps & { projectId: string | null; query: string }) {
  if (projectId !== null) return <ProjectProcess {...section} projectId={projectId} />;
  return query === IMPROVEMENTS ? <ImprovementProcess {...section} /> : <GlobalProcess {...section} />;
}

export const ProcessPage = extendable("aop.page.Process", 1, function ProcessPage() {
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useLiveData(async () => {
    const [view, projects, files] = await Promise.all([api.process(), api.projects(), api.configFiles()]);
    return { ...view, projects, files };
  }, "process");
  const projectId = params.get("project");
  const otherQuery = params.get("view") === "improvements" ? IMPROVEMENTS : GLOBAL;
  const query = projectId !== null ? projectQuery(projectId) : otherQuery;
  return (
    <SubPage title="Process" error={error}>
      {data && data.problems.length > 0 ? (
        <ProblemBanner title="The process is invalid, so no new agents start until it's fixed" problems={data.problems} />
      ) : null}
      {data ? (
        <>
          <ProcessPicker data={data} projectId={projectId} query={query} onPick={(next) => setParams(next)} />
          <ChosenProcess key={query} data={data} reload={reload} projectId={projectId} query={query} />
          <p className="settings-note">
            The global stages ({globalStageNames}) can be reached from any stage, so they live outside these graphs.
          </p>
        </>
      ) : null}
    </SubPage>
  );
});
