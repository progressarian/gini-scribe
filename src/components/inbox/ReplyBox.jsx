import { useId, useRef } from "react";
import { Paperclip, Send, X } from "lucide-react";
import Ico from "../giniflow/Ico";
import { ATTACHMENT_TYPES, extensionOf, sizeText } from "./attachments";
import TextArea from "../ui/TextArea.jsx";

function FileRow({ item, upload, onRemove }) {
  const current = upload?.id === item.id;
  return (
    <li className={current ? "is-uploading" : undefined}>
      <span className="inbox-file__type" aria-hidden="true">
        {extensionOf(item.file.name)}
      </span>
      <span className="inbox-file__text">
        <span className="inbox-file__name">{item.file.name}</span>
        <span className="inbox-file__detail">
          {current ? `Uploading ${upload.percent}%` : sizeText(item.file.size)}
        </span>
        {current ? (
          <progress value={upload.percent} max={100} aria-label={`Uploading ${item.file.name}`} />
        ) : null}
      </span>
      {upload ? null : (
        <button type="button" aria-label={`Remove ${item.file.name}`} onClick={onRemove}>
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

export default function ReplyBox({ reply, patientName, senderLabel }) {
  const picker = useRef(null);
  const id = useId();
  const busy = Boolean(reply.upload) || reply.sending;
  return (
    <form
      className="inbox-reply"
      onSubmit={(e) => {
        e.preventDefault();
        reply.submit();
      }}
    >
      {reply.error ? (
        <p className="inbox-reply__error" role="alert">
          {reply.error}
        </p>
      ) : null}
      <input
        ref={picker}
        type="file"
        accept={ATTACHMENT_TYPES.join(",")}
        multiple
        hidden
        onChange={(e) => {
          reply.addFiles(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />
      <div className="inbox-reply__box">
        {reply.files.length ? (
          <ul className="inbox-reply__files" aria-label="Files to send">
            {reply.files.map((item) => (
              <FileRow
                key={item.id}
                item={item}
                upload={reply.upload}
                onRemove={() => reply.removeFile(item.id)}
              />
            ))}
          </ul>
        ) : null}
        <label className="sr-only" htmlFor={id}>
          Reply to {patientName}
        </label>
        <TextArea
          id={id}
          rows={1}
          value={reply.text}
          disabled={Boolean(reply.upload)}
          placeholder={`Reply to ${patientName} as ${senderLabel}`}
          onChange={(e) => reply.changeText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            reply.submit();
          }}
        />
        <div className="inbox-reply__actions">
          <button
            type="button"
            className="station-bar-btn inbox-reply__attach"
            disabled={busy}
            title="Images or PDFs, up to 10 MB each"
            onClick={() => picker.current?.click()}
          >
            <Ico as={Paperclip} /> Attach
          </button>
          <span className="inbox-reply__hint">
            <kbd>Enter</kbd> to send <kbd>Shift</kbd> <kbd>Enter</kbd> for a new line
          </span>
          {reply.hasContent && !busy ? (
            <button type="button" className="station-bar-btn" onClick={reply.clear}>
              Clear
            </button>
          ) : null}
          <button
            type="submit"
            className="station-bar-btn station-bar-btn--primary"
            disabled={!reply.hasContent || busy}
          >
            <Ico as={Send} />
            {reply.upload
              ? `Uploading ${reply.upload.current} of ${reply.upload.total}`
              : reply.sending
                ? "Sending…"
                : "Send reply"}
          </button>
        </div>
      </div>
    </form>
  );
}
