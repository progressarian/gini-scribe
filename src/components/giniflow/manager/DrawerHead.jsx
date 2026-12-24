import { X } from "lucide-react";
import { Ico } from "../flowIcons";
import InfoTip from "../../ui/InfoTip";

export default function DrawerHead({
  icon,
  title,
  titleId,
  sub = null,
  info = null,
  infoLabel = "this list",
  onClose,
}) {
  return (
    <div className="dr-hd">
      <span className="dr-ico">
        <Ico icon={icon} size={18} />
      </span>
      <div className="dr-text">
        <div className="info-tip-row">
          <h2 className="dr-title" id={titleId}>
            {title}
          </h2>
          {info && <InfoTip label={infoLabel}>{info}</InfoTip>}
        </div>
        {sub && <p className="dr-sub">{sub}</p>}
      </div>
      <button type="button" className="mgr-x" aria-label="Close" onClick={onClose}>
        <Ico icon={X} size={16} />
      </button>
    </div>
  );
}
