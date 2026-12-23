import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { extendable } from "../extendable/extendable.js";

/** Projects, Improvements and Extensions, side by side at the top of the home page, with that tab's one action. */
export const HomeTabs = extendable("aop.common.HomeTabs", 1, function HomeTabs({ action }: { action: ReactNode }) {
  const tab = ({ isActive }: { isActive: boolean }) => `home-tab${isActive ? " home-tab-active" : ""}`;
  return (
    <div className="projects-head">
      <nav className="home-tabs" aria-label="Home">
        <NavLink to="/" end className={tab}>
          Projects
        </NavLink>
        <NavLink to="/improvements" className={tab}>
          Improvements
        </NavLink>
        <NavLink to="/extensions" className={tab}>
          Extensions
        </NavLink>
      </nav>
      {action}
    </div>
  );
});
