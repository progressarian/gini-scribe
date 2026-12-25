import { MessagesSquare } from "lucide-react";
import { LabEmpty } from "../giniflow/lab/LabSection";
import "./chat.css";

export default function ChatLayout({ listTitle, listDetail, list, open, hint, children }) {
  return (
    <div className={`chat${open ? " is-open" : ""}`}>
      <section className="chat-list" aria-label={listTitle}>
        <header className="chat-list__head">
          <h2>{listTitle}</h2>
          <span aria-live="polite">{listDetail}</span>
        </header>
        <div className="chat-list__scroll">{list}</div>
      </section>
      <section className="chat-pane" aria-label="Conversation">
        {open ? (
          children
        ) : (
          <LabEmpty icon={MessagesSquare} title="Choose a conversation">
            {hint}
          </LabEmpty>
        )}
      </section>
    </div>
  );
}
