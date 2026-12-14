const CHANGE_BADGE = {
  new: { tone: "b-blu", label: "New" },
  changed: { tone: "b-amb", label: "Changed" },
  paused: { tone: "b-amb", label: "On hold" },
  stopped: { tone: "b-red", label: "Stopped" },
};

export default function MedicineGroup({ group, renderNote }) {
  return (
    <div className="hr-case-block">
      <div className="hr-case-top">
        <span className="badge b-ink">{group.label || group.key}</span>
        <span className="sp sp-process">{group.medicines.length}</span>
      </div>
      {group.medicines.map((m) => (
        <div className="test-row" key={m.medicationId || m.name}>
          <div className="tr-name">
            {m.name}
            {m.external && <span className="badge b-ink"> Ext</span>}
            <div className="pc-meta">
              {[m.dose, m.frequency, (m.whenToTake || []).join(", ")].filter(Boolean).join(" · ")}
            </div>
            {renderNote?.(m)}
          </div>
          {CHANGE_BADGE[m.changeType] && (
            <div className="tr-status">
              <span className={`badge ${CHANGE_BADGE[m.changeType].tone}`}>
                {CHANGE_BADGE[m.changeType].label}
              </span>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
