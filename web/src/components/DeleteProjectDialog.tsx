import { useState } from "react";
import type { ProjectRow } from "../../../src/shared/projects/types.js";
import { extendable } from "../extendable/extendable.js";
import { api } from "../lib/api.js";
import { useAction } from "../lib/useAction.js";
import { Dialog } from "./Dialog.js";

export const DeleteProjectDialog = extendable("aop.common.DeleteProjectDialog", 1, function DeleteProjectDialog({
  project,
  onClose,
  onDone,
}: {
  project: ProjectRow;
  onClose: () => void;
  /** Called after the project has been deleted. */
  onDone: () => void;
}) {
  const [typed, setTyped] = useState("");
  // Running onDone as the reload keeps the dialog open with the reason if the server refuses.
  const { busy, error, run } = useAction(async () => onDone());
  return (
    <Dialog
      title="Delete project"
      busy={busy}
      onClose={onClose}
      onSubmit={() => void run(() => api.deleteProject(project.id))}
      error={error}
      submitLabel="Delete permanently"
      submitClass="btn-danger"
      canSubmit={typed.trim() === project.name.trim()}
    >
      <p className="dialog-text">
        This permanently deletes <strong>{project.name}</strong> from AOP, with all its nodes, edges, links, messages,
        events and runs. It can't be undone.
      </p>
      <label>
        Type the project's name to confirm
        <input autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </label>
    </Dialog>
  );
});
