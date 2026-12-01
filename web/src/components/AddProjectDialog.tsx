import { useState } from "react";
import { extendable } from "../extendable/extendable.js";
import { api } from "../lib/api.js";
import { useLiveData } from "../lib/live.js";
import { useAction } from "../lib/useAction.js";
import { Dialog } from "./Dialog.js";
import { RepoPathHint } from "./RepoPathHint.js";

export const AddProjectDialog = extendable("aop.common.AddProjectDialog", 1, function AddProjectDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  /** Called after the project has saved. */
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  // Running onDone as the reload keeps the dialog open with the reason if the server refuses.
  const { busy, error, run } = useAction(async () => onDone());
  const { data: config } = useLiveData(() => api.config(), "config");
  return (
    <Dialog
      title="Add project"
      busy={busy}
      onClose={onClose}
      onSubmit={() => void run(() => api.addProject(name, path.trim() || null))}
      error={error}
      submitLabel="Add project"
      canSubmit={name.trim() !== ""}
    >
      <label>
        Name
        <input autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        <span>
          Repo path <span className="muted">(optional)</span>
        </span>
        <input className="mono" spellCheck={false} value={path} onChange={(e) => setPath(e.target.value)} />
      </label>
      <RepoPathHint openFrom={config?.settings?.open_from_path ?? null} />
    </Dialog>
  );
});
