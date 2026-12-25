import { ArrowLeft } from "lucide-react";
import Ico from "../giniflow/Ico";
import { initialOf } from "./chatText";

export default function ChatHeader({ name, detail, note, onBack }) {
  return (
    <header className="chat-head">
      <button type="button" className="station-bar-btn chat-head__back" onClick={onBack}>
        <Ico as={ArrowLeft} /> Back
      </button>
      <span className="chat-avatar" aria-hidden="true">
        {initialOf(name)}
      </span>
      <div className="chat-head__who">
        <h2>{name}</h2>
        <p>{detail}</p>
      </div>
      {note ? <span className="chat-head__note">{note}</span> : null}
    </header>
  );
}
