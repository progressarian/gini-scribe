import { useEffect, useRef, useState } from "react";
import { useSendReply } from "../../queries/hooks/useSendReply";
import { toast } from "../../stores/uiStore";
import { requestErrorOf } from "../billing/format";
import { sortPicked, uploadAttachment } from "./attachments";

export default function useReply({ conversation, patientName, senderName, draft, onDraft }) {
  const [text, setText] = useState(draft.text);
  const [files, setFiles] = useState(draft.files);
  const [error, setError] = useState("");
  const [upload, setUpload] = useState(null);
  const send = useSendReply({ conversationId: conversation.id, senderName });
  const shown = useRef(true);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const changeText = (next) => {
    setText(next);
    onDraft({ text: next });
  };
  const changeFiles = (next) => {
    setFiles(next);
    onDraft({ files: next });
  };
  const fail = (message) => {
    setError(message);
    if (!shown.current) toast(`${patientName}: ${message}`, "error", 8000);
  };

  const sendFiles = async (queue) => {
    const failed = [];
    for (const [index, item] of queue.entries()) {
      const step = { id: item.id, current: index + 1, total: queue.length };
      setUpload({ ...step, percent: 0 });
      try {
        const attachment = await uploadAttachment(conversation.id, item.file, (percent) =>
          setUpload({ ...step, percent }),
        );
        await send.mutateAsync({ message: undefined, ...attachment });
      } catch (err) {
        failed.push(item);
        fail(`${item.file.name} was not sent. ${requestErrorOf(err, "Try again.")}`);
      }
    }
    setUpload(null);
    return failed;
  };

  const submit = async () => {
    const message = text.trim();
    if ((!message && !files.length) || upload || send.isPending) return;
    setError("");
    if (files.length) changeFiles(await sendFiles(files));
    if (!message) return;
    changeText("");
    try {
      await send.mutateAsync({ message });
    } catch (err) {
      changeText(message);
      fail(requestErrorOf(err, "The reply was not sent. Try again."));
    }
  };

  const addFiles = (picked) => {
    const { accepted, problem } = sortPicked(picked);
    setError(problem);
    if (accepted.length) changeFiles([...files, ...accepted]);
  };

  return {
    text,
    files,
    error,
    upload,
    sending: send.isPending,
    hasContent: Boolean(text.trim() || files.length),
    changeText,
    addFiles,
    removeFile: (id) => changeFiles(files.filter((item) => item.id !== id)),
    clear: () => {
      changeText("");
      changeFiles([]);
      setError("");
    },
    submit,
  };
}
