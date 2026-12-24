import { useId } from "react";
import { ChevronRight, Eye, EyeOff } from "lucide-react";
import InfoTip from "../../ui/InfoTip";
import Ico from "../Ico";

export function LabEmpty({ icon, title, children, action }) {
  return (
    <div className="lab-empty">
      {icon && (
        <span className="lab-empty__icon">
          <Ico as={icon} size={20} />
        </span>
      )}
      <p className="lab-empty__title">{title}</p>
      {children && <p className="lab-empty__text">{children}</p>}
      {action && (
        <button type="button" className="st-btn st-btn-g" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}

export function LabGroup({ icon, title, hint, count, children }) {
  const id = useId();
  return (
    <section className="lab-group" aria-labelledby={id}>
      <div className="lab-group__head">
        <h3 className="lab-group__title" id={id}>
          {icon && <Ico as={icon} />}
          <span>{title}</span>
          <span className="lab-count">{count}</span>
        </h3>
        {hint && <InfoTip label={title}>{hint}</InfoTip>}
      </div>
      <ul className="pt-list">{children}</ul>
    </section>
  );
}

export function TestStatusToggle({ shown, onToggle }) {
  return (
    <button type="button" className="lab-stage__action" aria-expanded={shown} onClick={onToggle}>
      <Ico as={shown ? EyeOff : Eye} size={13} />
      {shown ? "Hide test status" : "Show test status"}
    </button>
  );
}

export default function LabSection({
  icon,
  iconNode,
  tone,
  title,
  count,
  detail,
  open = true,
  onToggle,
  action,
  className = "",
  children,
}) {
  const id = useId();
  const countAfterAction = !!action && !onToggle;
  const countBadge = count === undefined ? null : <span className="lab-count">{count}</span>;
  const heading = (
    <>
      <span className="lab-stage__icon">{iconNode || <Ico as={icon} size={15} />}</span>
      <span className="lab-stage__title">{title}</span>
      {detail && <span className="lab-stage__detail">{detail}</span>}
      {!countAfterAction && countBadge}
    </>
  );
  return (
    <section className={`lab-stage ${className}`.trim()} data-tone={tone} aria-labelledby={id}>
      <div className="lab-stage__bar">
        <h2 className="lab-stage__head" id={id}>
          {onToggle ? (
            <button
              type="button"
              className="lab-stage__toggle"
              aria-expanded={open}
              aria-controls={`${id}-body`}
              onClick={onToggle}
            >
              {heading}
              <span className={`lab-stage__chev${open ? " open" : ""}`}>
                <Ico as={ChevronRight} size={16} />
              </span>
            </button>
          ) : (
            heading
          )}
        </h2>
        {action}
        {countAfterAction && countBadge}
      </div>
      <div id={`${id}-body`} hidden={!open}>
        {children}
      </div>
    </section>
  );
}
