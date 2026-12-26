import { MessageSquare } from "lucide-react";
import { Link } from "react-router-dom";
import { initialOf } from "../chat/chatText";
import TimeStamp from "../medicineRequests/TimeStamp";
import HomePanel from "./HomePanel";

function MessageRow({ message, onOpen }) {
  const unread = !message.is_read;
  const name = message.patient_name || message.sender_name || "Patient";
  return (
    <li>
      <button
        type="button"
        className={`hm-row${unread ? " is-unread" : ""}`}
        onClick={() => onOpen(message)}
      >
        <span className="mreq-avatar" aria-hidden="true">
          {initialOf(name)}
        </span>
        <span className="hm-row__text">
          <span className="hm-row__name">
            {name}
            {unread ? <span className="hm-new">New</span> : null}
          </span>
          <span className="hm-row__detail hm-row__detail--line">{message.message || ""}</span>
        </span>
        <TimeStamp at={message.sent_at || message.created_at} />
      </button>
    </li>
  );
}

export default function MessagesPanel({ messages, unread, loading, onOpen }) {
  return (
    <HomePanel
      icon={MessageSquare}
      title="Patient messages"
      count={unread ? `${unread} unread` : undefined}
      loading={loading}
      isEmpty={messages.length === 0}
      empty={{
        title: "No messages yet",
        hint: "Messages patients send from the MyHealth Genie app appear here.",
      }}
      action={
        <Link className="lab-stage__action" to="/messages">
          View all
        </Link>
      }
    >
      {messages.map((message) => (
        <MessageRow key={message.id} message={message} onOpen={onOpen} />
      ))}
    </HomePanel>
  );
}
