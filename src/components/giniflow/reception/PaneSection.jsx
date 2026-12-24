import { useId } from "react";
import Ico from "../Ico";
import "./paneSection.css";

export function PaneNote({ icon, tone = "info", role, children }) {
  return (
    <div className="pane-note" data-tone={tone} role={role}>
      {icon && <Ico as={icon} size={15} />}
      <div className="pane-note__text">{children}</div>
    </div>
  );
}

export default function PaneSection({ title, meta = null, flush = false, children }) {
  const id = useId();
  return (
    <section className="pane-sec" aria-labelledby={id}>
      <div className="pane-sec__head">
        <h3 className="pane-sec__title" id={id}>
          {title}
        </h3>
        {meta && <span className="pane-sec__meta">{meta}</span>}
      </div>
      <div className={flush ? "pane-sec__flush" : "pane-sec__body"}>{children}</div>
    </section>
  );
}
