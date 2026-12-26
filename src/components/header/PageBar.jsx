import { useLocation } from "react-router-dom";
import { LayoutGrid } from "lucide-react";
import { navItemAt } from "../../config/navigation";
import "./header.css";

const OTHER_TITLES = {
  "/plan": "Plan",
  "/vitals": "Vitals",
  "/mo": "Medical officer",
  "/consultant": "Consultant",
  "/messages": "Messages",
  "/quick": "Quick entry",
};

export default function PageBar({ menu, actions }) {
  const { pathname } = useLocation();
  const item = navItemAt(pathname);
  const Icon = item?.icon ?? LayoutGrid;
  return (
    <header className="header">
      {menu}
      <span className="header__icon">
        <Icon size={16} strokeWidth={2.2} aria-hidden="true" />
      </span>
      <span className="header__title">
        {OTHER_TITLES[pathname] ?? item?.label ?? "Gini Scribe"}
      </span>
      {actions}
    </header>
  );
}
