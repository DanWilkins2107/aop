import { extendable } from "../extendable/extendable.js";
import { ApiFailure, failureText } from "../lib/api.js";
import { ProblemBanner } from "./ProblemBanner.js";

/** Shows a failed load. An invalid config lists every problem. */
export const ErrorNotice = extendable("aop.common.ErrorNotice", 1, function ErrorNotice({ error }: { error: unknown }) {
  const problems =
    error instanceof ApiFailure && error.code === "config_invalid" && Array.isArray(error.details)
      ? (error.details as string[])
      : [];
  return <ProblemBanner title={failureText(error)} problems={problems} />;
});
