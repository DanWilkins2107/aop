import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { extendable } from "../extendable/extendable.js";

/** Tabs that extensions add, each a `NavLink` with the class `home-tab`. AOP has none of its own. */
const ExtraHomeTabs = extendable("aop.common.ExtraHomeTabs", 1, function ExtraHomeTabs() {
  return null;
});

/** Projects, any tabs extensions add, and Extensions, side by side at the top of the home page, with that tab's one action. */
export const HomeTabs = extendable("aop.common.HomeTabs", 1, function HomeTabs({ action }: { action: ReactNode }) {
  const tab = ({ isActive }: { isActive: boolean }) => `home-tab${isActive ? " home-tab-active" : ""}`;
  return (
    <div className="projects-head">
      <nav className="home-tabs" aria-label="Home">
        <NavLink to="/" end className={tab}>
          Projects
        </NavLink>
        <ExtraHomeTabs />
        <NavLink to="/extensions" className={tab}>
          Extensions
        </NavLink>
      </nav>
      {action}
    </div>
  );
});
