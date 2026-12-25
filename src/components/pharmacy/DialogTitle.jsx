import InfoTip from "../ui/InfoTip";
import "./DialogTitle.css";

export default function DialogTitle({ id, info = null, children }) {
  const heading = (
    <h2 id={id} className="bill-dialog__title">
      {children}
    </h2>
  );
  if (!info) return heading;
  return (
    <div className="dlg-title">
      {heading}
      <InfoTip label="this form">{info}</InfoTip>
    </div>
  );
}
