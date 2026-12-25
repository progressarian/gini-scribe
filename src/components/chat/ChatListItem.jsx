import { initialOf } from "./chatText";

export default function ChatListItem({
  name,
  detail,
  when,
  preview,
  unread = 0,
  selected,
  onOpen,
}) {
  return (
    <li>
      <button
        type="button"
        className={`chat-item${selected ? " is-on" : ""}${unread ? " is-unread" : ""}`}
        aria-current={selected ? "true" : undefined}
        onClick={onOpen}
      >
        <span className="chat-avatar" aria-hidden="true">
          {initialOf(name)}
        </span>
        <span className="chat-item__text">
          <span className="chat-item__top">
            <span className="chat-item__name">{name}</span>
            <span className="chat-item__when">{when}</span>
          </span>
          <span className="chat-item__detail">{detail}</span>
          <span className="chat-item__top">
            <span className="chat-item__preview">{preview}</span>
            {unread ? <span className="chat-item__unread">{unread} new</span> : null}
          </span>
        </span>
      </button>
    </li>
  );
}
