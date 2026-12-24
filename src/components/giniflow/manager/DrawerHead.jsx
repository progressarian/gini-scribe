import { X } from "lucide-react";
import { Ico } from "../flowIcons";

export default function DrawerHead({ icon, title, titleId, sub, onClose }) {
  return (
    <div className="dr-hd">
      <span className="dr-ico">
        <Ico icon={icon} size={18} />
      </span>
      <div className="dr-text">
        <h2 className="dr-title" id={titleId}>
          {title}
        </h2>
        <p className="dr-sub">{sub}</p>
      </div>
      <button type="button" className="mgr-x" aria-label="Close" onClick={onClose}>
        <Ico icon={X} size={16} />
      </button>
    </div>
  );
}
