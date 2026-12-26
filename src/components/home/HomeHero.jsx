import Ico from "../giniflow/Ico";

const greetingAt = (hour) =>
  hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

export default function HomeHero({ name, scope, actions }) {
  const now = new Date();
  const today = now.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return (
    <section className="hm-hero" aria-label="Welcome">
      <div className="hm-hero__text">
        <h2 className="hm-hero__title">
          {greetingAt(now.getHours())}
          {name ? `, ${name}` : ""}
        </h2>
        <p className="hm-hero__sub">
          <span>{today}</span>
          {scope ? <span className="hm-hero__scope">{scope}</span> : null}
        </p>
      </div>
      {actions.length ? (
        <div className="hm-hero__actions">
          {actions.map(({ label, icon, onClick, primary }) => (
            <button
              key={label}
              type="button"
              className={`hm-act${primary ? " hm-act--primary" : ""}`}
              onClick={onClick}
            >
              <Ico as={icon} size={15} /> {label}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
