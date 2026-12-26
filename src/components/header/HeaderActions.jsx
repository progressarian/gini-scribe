import { LogOut, Search } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { PAGE_CAPABILITIES, navOffersPath } from "../../config/routes";
import { hasAnyCapability } from "../../../shared/permissions";
import NotificationBell from "../NotificationBell";
import "./header.css";

const SEARCH_PATH = "/find";

export default function HeaderActions({ doctor, onLogout }) {
  const { pathname } = useLocation();
  const canSearch =
    pathname !== SEARCH_PATH &&
    navOffersPath(doctor?.role, SEARCH_PATH) &&
    hasAnyCapability(doctor, PAGE_CAPABILITIES[SEARCH_PATH]);
  return (
    <div className="hdr-actions no-print">
      {canSearch ? (
        <Link
          className="hdr-search"
          to={SEARCH_PATH}
          aria-label="Search patient"
          title="Search patient"
        >
          <Search size={15} aria-hidden="true" />
          <span className="hdr-label">Search patient</span>
        </Link>
      ) : null}
      <NotificationBell />
      <button
        type="button"
        className="hdr-logout"
        aria-label="Logout"
        title={doctor?.name ? `Logout ${doctor.name}` : "Logout"}
        onClick={onLogout}
      >
        <LogOut size={15} aria-hidden="true" />
        <span className="hdr-label">Logout</span>
      </button>
    </div>
  );
}
