import { useState } from "react";
import { ApiFailure, api, failureText } from "../lib/api.js";
import { useLiveData } from "../lib/live.js";
import { extendable } from "../extendable/extendable.js";
import { Dialog } from "./Dialog.js";

/** Why a restart was refused: each problem with the config, or whatever else went wrong. */
function problemsOf(failure: unknown): string[] {
  const details = failure instanceof ApiFailure && failure.code === "config_invalid" ? failure.details : null;
  return Array.isArray(details) ? details.map(String) : [failureText(failure)];
}

/**
 * The top bar's restart, shown once the config, a process file or a prompt differs from what AOP loaded.
 * It stays, saying so, until the new server answers.
 */
export const RestartButton = extendable("aop.common.RestartButton", 1, function RestartButton() {
  // Only a notice that anything may have changed can be about the config.
  const { data, reload } = useLiveData(() => api.restartState(), "restart", { affects: (notice) => notice.project_ids === null });
  const [asking, setAsking] = useState(false);
  const [problems, setProblems] = useState<string[] | null>(null);
  if (!data?.can_restart || (data.changed.length === 0 && !data.restarting)) return null;

  const restart = async () => {
    setAsking(true);
    try {
      await api.restart();
      setProblems(null);
      await reload();
    } catch (failure) {
      setProblems(problemsOf(failure));
    } finally {
      setAsking(false);
    }
  };
  const busy = asking || data.restarting;
  return (
    <>
      <button
        type="button"
        className="restart-button"
        disabled={busy}
        title={`Changed since AOP started:\n${data.changed.join("\n")}\n\nRunning Claude agents pick up where they left off. Others start their stage again.`}
        onClick={() => void restart()}
      >
        {busy ? "Restarting…" : "Restart to apply changes"}
      </button>
      {problems !== null ? (
        <Dialog
          title="AOP didn't restart"
          busy={busy}
          onClose={() => setProblems(null)}
          onSubmit={() => void restart()}
          error={null}
          submitLabel="Try again"
        >
          <p className="dialog-text">It's still running as it was. Fix this first:</p>
          <ul className="problem-list">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Dialog>
      ) : null}
    </>
  );
});
