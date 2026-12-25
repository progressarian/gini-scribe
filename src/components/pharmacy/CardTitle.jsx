import Ico from "../giniflow/Ico";
import InfoTip from "../ui/InfoTip";

export default function CardTitle({ icon, id, info = null, children }) {
  return (
    <>
      <h2 id={id} className="flow-sec-title phx-title">
        <span className="phx-title__icon">
          <Ico as={icon} size={15} />
        </span>
        <span className="phx-title__text">{children}</span>
      </h2>
      {info ? <InfoTip label="this section">{info}</InfoTip> : null}
    </>
  );
}
