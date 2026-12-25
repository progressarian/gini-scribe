export default function ChatBubble({ side, alert = false, meta, children }) {
  return (
    <article className={`chat-msg chat-msg--${side}${alert ? " chat-msg--alert" : ""}`}>
      <div className="chat-msg__box">
        {children}
        <p className="chat-msg__meta">{meta}</p>
      </div>
    </article>
  );
}
