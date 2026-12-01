import { Link } from "react-router-dom";
import { extendable } from "../extendable/extendable.js";

/** Says where agents start without a repo path, once the config has said. */
export const RepoPathHint = extendable("aop.common.RepoPathHint", 1, function RepoPathHint({ openFrom }: { openFrom: string | null }) {
  if (!openFrom) return null;
  return (
    <p className="field-hint">
      With no path, they start in <code>{openFrom}</code> - this is set in your <Link to="/settings">global config</Link>.
    </p>
  );
});
