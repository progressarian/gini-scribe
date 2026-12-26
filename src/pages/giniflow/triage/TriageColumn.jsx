import { useId } from "react";
import { Hourglass } from "lucide-react";
import Ico from "../../../components/giniflow/Ico";
import { COLUMN_ICONS } from "./columnIcons";
import TriageCard from "./TriageCard";

const EMPTY_TEXT = {
  no_reports: "Everyone on this day has numbers on file.",
  in_control: "Nobody is at target yet.",
};

export default function TriageColumn({
  column,
  filtering,
  onAssign,
  onUpload,
  onOpen,
  busyId,
  rxMosFor,
  onPickRxMo,
}) {
  const id = useId();
  const icon = COLUMN_ICONS[column.key] || Hourglass;
  return (
    <section
      className={`tri-col${column.cards.length ? "" : " is-empty"}`}
      data-tone={column.tone}
      aria-labelledby={id}
    >
      <header className="tri-col__head">
        <span className="lab-stage__icon">
          <Ico as={icon} size={15} />
        </span>
        <div className="tri-col__text">
          <h2 className="tri-col__title" id={id}>
            {column.short}
          </h2>
          <p className="tri-col__lead">{column.lead}</p>
        </div>
        <span className="lab-count">{column.count}</span>
      </header>
      <div className="tri-col__body">
        {column.cards.length === 0 ? (
          <div className="tri-col__empty">
            <Ico as={icon} size={18} />
            <p>
              {filtering
                ? "No patients here match these filters."
                : EMPTY_TEXT[column.key] || "No patients in this column."}
            </p>
          </div>
        ) : (
          column.cards.map((card) => (
            <TriageCard
              key={card.visitId}
              card={card}
              onAssign={onAssign}
              onUpload={onUpload}
              onOpen={onOpen}
              busy={busyId === card.visitId}
              rxMos={rxMosFor ? rxMosFor(card) : []}
              onPickRxMo={onPickRxMo}
            />
          ))
        )}
      </div>
    </section>
  );
}
