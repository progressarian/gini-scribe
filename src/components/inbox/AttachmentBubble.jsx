import { RotateCcw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import api from "../../services/api";
import { extensionOf, sizeText } from "./attachments";

const isUnsent = (message) => !message.id || String(message.id).startsWith("tmp-");

function FileCard({ name, detail, extension, onOpen }) {
  const Box = onOpen ? "button" : "div";
  return (
    <Box
      className="inbox-file"
      {...(onOpen ? { type: "button", onClick: onOpen } : { role: "status" })}
    >
      <span className="inbox-file__type" aria-hidden="true">
        {extension}
      </span>
      <span className="inbox-file__text">
        <span className="inbox-file__name">{name}</span>
        <span className="inbox-file__detail">{detail}</span>
      </span>
    </Box>
  );
}

export default function AttachmentBubble({ message, conversationId, onOpen }) {
  const unsent = isUnsent(message);
  const isImage = (message.attachment_mime || "").startsWith("image/");
  const link = useQuery({
    queryKey: ["conversations", conversationId, "attachment", message.id],
    queryFn: async () =>
      (await api.get(`/api/conversations/${conversationId}/messages/${message.id}/attachment-url`))
        .data?.url ?? null,
    enabled: !unsent,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const url = link.data;
  const name = message.attachment_name || (isImage ? "Image" : "File");
  const extension = extensionOf(message.attachment_name);

  if (unsent) return <FileCard name={name} detail="Sending…" extension={extension} />;
  if (link.isError || (link.isSuccess && !url)) {
    return (
      <button type="button" className="inbox-file-retry" onClick={() => link.refetch()}>
        <RotateCcw size={13} aria-hidden="true" /> Could not load {name}. Try again
      </button>
    );
  }
  if (!url) return <FileCard name={name} detail="Preparing preview…" extension={extension} />;

  const open = () =>
    onOpen({
      url,
      mimeType: message.attachment_mime || (isImage ? "image/jpeg" : "application/pdf"),
      fileName: name,
    });

  if (isImage) {
    return (
      <button type="button" className="inbox-image" onClick={open} aria-label={`Open ${name}`}>
        <img src={url} alt={name} />
      </button>
    );
  }
  return (
    <FileCard
      name={name}
      detail={[sizeText(message.attachment_size), "Click to open"].filter(Boolean).join(" · ")}
      extension={extension}
      onOpen={open}
    />
  );
}
