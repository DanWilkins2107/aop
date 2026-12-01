import type { ReactNode } from "react";
import { extendable } from "../extendable/extendable.js";

/** A danger banner listing every problem, which is what a human needs to fix them. */
export const ProblemBanner = extendable("aop.common.ProblemBanner", 1, function ProblemBanner({
  title,
  problems,
}: {
  title: ReactNode;
  problems: string[];
}) {
  return (
    <div className="banner banner-danger" role="alert">
      <strong>{title}</strong>
      {problems.length > 0 ? (
        <ul className="problem-list">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
});
