import LabSection from "../../giniflow/lab/LabSection";
import { fromPaise } from "../format";

export default function AmountList({ icon, tone, title, note, rows, empty, testId }) {
  const largest = Math.max(...rows.map((row) => row.amount), 0);
  return (
    <div data-testid={testId}>
      <LabSection icon={icon} tone={tone} title={title}>
        <div className="audit-list">
          {note ? <p className="audit-list__note">{note}</p> : null}
          {rows.length ? (
            <ul>
              {rows.map((row) => (
                <li key={row.key}>
                  <span>
                    {row.label} <span className="audit-list__meta">{row.meta}</span>
                  </span>
                  <strong>{fromPaise(row.amount)}</strong>
                  <span className="audit-list__bar" aria-hidden="true">
                    <span
                      style={{
                        width: `${largest > 0 ? Math.max(0, (row.amount / largest) * 100) : 0}%`,
                      }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="audit-list__note">{empty}</p>
          )}
        </div>
      </LabSection>
    </div>
  );
}
