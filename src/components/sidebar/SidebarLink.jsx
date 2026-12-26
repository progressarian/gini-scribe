import { NavLink } from "react-router-dom";
import { isOnPath } from "../../config/navigation";
import NavCount from "./NavCount";

export default function SidebarLink({ item, navState, pathname, nested = false, onTip, ...rest }) {
  const active = isOnPath(item, pathname);
  const count = item.count?.(navState) ?? 0;
  const Icon = item.icon;
  return (
    <NavLink
      to={item.path}
      end={item.path === "/"}
      className={`tab-btn${nested ? " tab-btn--nested" : ""} ${active ? "tab-btn--active" : "tab-btn--inactive"}`}
      aria-current={active ? "page" : undefined}
      onMouseEnter={(e) => onTip?.(item.label, e.currentTarget)}
      onMouseLeave={() => onTip?.(null)}
      onFocus={(e) => onTip?.(item.label, e.currentTarget)}
      onBlur={() => onTip?.(null)}
      {...rest}
    >
      <Icon size={nested ? 16 : 18} className="tab-btn__icon" aria-hidden="true" />
      <span className="tab-btn__label">{item.label}</span>
      <NavCount value={count} alert={Boolean(item.countLabel)} label={item.countLabel?.(count)} />
    </NavLink>
  );
}
