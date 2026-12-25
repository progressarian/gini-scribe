import Ico from "../../giniflow/Ico";

export default function CardIcon({ icon, tone = "collected" }) {
  return (
    <span className="lab-stage__icon" data-tone={tone}>
      <Ico as={icon} size={15} />
    </span>
  );
}
