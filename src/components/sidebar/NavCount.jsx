export default function NavCount({ value, alert, label }) {
  if (!value) return null;
  return (
    <span className={`tab-count${alert ? " tab-count--alert" : ""}`} aria-label={label}>
      {value > 99 ? "99+" : value}
    </span>
  );
}
