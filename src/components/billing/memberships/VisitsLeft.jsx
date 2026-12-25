export default function VisitsLeft({ label, left, total }) {
  if (!total) return null;
  return (
    <div className="mreg-left" data-empty={left === 0 || undefined}>
      <span>{label}</span>
      <span className="mreg-left__count">
        <strong>{left}</strong> of {total}
      </span>
      <span className="mreg-left__bar" aria-hidden="true">
        <span style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
      </span>
    </div>
  );
}
