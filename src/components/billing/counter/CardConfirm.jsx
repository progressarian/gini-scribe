import "./cardConfirm.css";

export default function CardConfirm({ name, meta, rows, warning, note, reason }) {
  return (
    <div className="card-confirm">
      <div className="card-confirm__who">
        <strong>{name}</strong>
        {meta ? <span>{meta}</span> : null}
      </div>
      <dl className="card-confirm__rows">
        {rows.map(({ label, before, after }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {before === undefined ? null : <span>{before} → </span>}
              <strong>{after}</strong>
            </dd>
          </div>
        ))}
      </dl>
      {warning ? <p className="card-confirm__warn">{warning}</p> : null}
      {note ? <p className="card-confirm__note">{note}</p> : null}
      {reason ? (
        <p className="card-confirm__reason">
          <span>Reason</span>
          {reason}
        </p>
      ) : null}
    </div>
  );
}
