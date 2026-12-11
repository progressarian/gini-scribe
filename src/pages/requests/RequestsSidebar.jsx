import {
  Bell,
  Building2,
  CalendarDays,
  FileBarChart,
  House,
  Settings,
  UsersRound,
} from "lucide-react";

// Only Patient requests exists in this preview; the rest show where it will sit.
const PLANNED_BEFORE = [["Dashboard", House]];
const PLANNED_AFTER = [
  ["Bookings", CalendarDays],
  ["Providers", Building2],
  ["Notifications", Bell],
  ["Reports", FileBarChart],
  ["Settings", Settings],
];

const Planned = ({ items }) =>
  items.map(([label, Icon]) => (
    <li key={label} className="preq-nav__item">
      <Icon size={20} aria-hidden="true" /> {label}
    </li>
  ));

export default function RequestsSidebar({ count }) {
  return (
    <aside className="preq-side">
      <p className="preq-side__brand">
        <strong>gini</strong> Scribe
        <small>Operations Portal</small>
      </p>
      <nav aria-label="Operations">
        <ul className="preq-nav">
          <Planned items={PLANNED_BEFORE} />
          <li className="preq-nav__item is-active">
            <UsersRound size={20} aria-hidden="true" />
            <a href="#requests" aria-current="page">
              Patient requests
            </a>
            <span className="preq-nav__count">{count}</span>
          </li>
          <Planned items={PLANNED_AFTER} />
        </ul>
      </nav>
    </aside>
  );
}
