import { Navigate, NavLink, useParams } from "react-router-dom";
import "./SectionedSettings.css";

export default function SectionedSettings({ groups, basePath, label, className = "" }) {
  const { section } = useParams();
  const sections = groups.flatMap((group) => group.sections);
  const current = sections.find((s) => s.key === section);
  if (!current) return <Navigate to={`${basePath}/${sections[0].key}`} replace />;
  const Section = current.render;
  return (
    <div className={`secset ${className}`.trim()}>
      <nav className="secset__side" aria-label={label}>
        {groups.map((group) => (
          <div key={group.title} className="secset__group">
            <div className="secset__grouptitle">{group.title}</div>
            {group.sections.map((s) => (
              <NavLink
                key={s.key}
                to={`${basePath}/${s.key}`}
                className={({ isActive }) => `secset__link${isActive ? " secset__link--on" : ""}`}
              >
                {s.label}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <section className="secset__main" aria-label={current.label}>
        <Section key={current.key} />
      </section>
    </div>
  );
}
