import { useEffect, useId, useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { usePatientBlockStatus } from "../../queries/hooks/usePatientBlocks";
import { qk } from "../../queries/keys";
import BillDialogLayer from "../billing/BillDialogLayer";
import { requestErrorOf } from "../billing/format";
import useDialog from "../billing/useDialog";
import { initialOf } from "../chat/chatText";
import BlockedBadge from "../ui/BlockedBadge";

export default function NewChatDialog({ role, onClose, onStarted }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState("");
  const titleId = useId();
  const searchId = useId();

  useEffect(() => {
    const timer = setTimeout(() => setAsked(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const found = useQuery({
    queryKey: ["genie-patients", "search", asked],
    queryFn: async () =>
      (await api.get("/api/genie-patients/search", { params: { q: asked } })).data?.data ?? [],
  });
  const patients = found.data ?? [];
  const blocks = usePatientBlockStatus(patients.map((p) => p.id).filter(Boolean)).data || {};

  const start = useMutation({
    mutationFn: async (patient) => {
      const { data } = await api.post(`/api/patients/${patient.id}/conversations/ensure`, {
        kind: role,
      });
      if (!data?.id) throw new Error("no conversation");
      await queryClient.invalidateQueries({ queryKey: qk.messages.conversations(role) });
      return data.id;
    },
    onSuccess: onStarted,
  });
  const close = () => !start.isPending && onClose();
  const ref = useDialog(true, close);

  return (
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={close} role="presentation">
        <div
          ref={ref}
          className="flow-card bill-dialog bill-ui--brand inbox-new"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bill-dialog__head">
            <h2 id={titleId} className="bill-dialog__title">
              Start a new chat
            </h2>
            <button type="button" className="flow-btn flow-btn-ghost flow-btn-mini" onClick={close}>
              <X size={14} aria-hidden="true" /> Close
            </button>
          </div>
          <div className="fset__field">
            <label htmlFor={searchId}>Patient</label>
            <input
              id={searchId}
              type="search"
              className="jb-assign"
              autoFocus
              value={search}
              placeholder="Search by name or phone"
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {start.isError ? (
            <p className="bill-dialog__error" role="alert">
              {requestErrorOf(start.error, "Could not start the chat. Try again.")}
            </p>
          ) : null}
          <div className="inbox-new__results" aria-live="polite">
            {found.isLoading ? (
              <p>Searching…</p>
            ) : found.isError ? (
              <p role="alert">Could not search patients. Try again.</p>
            ) : !patients.length ? (
              <p>{asked ? "No patients found." : "Type a name or phone number."}</p>
            ) : (
              <ul>
                {patients.map((patient) => (
                  <li key={patient.id}>
                    <button
                      type="button"
                      disabled={start.isPending}
                      onClick={() => start.mutate(patient)}
                    >
                      <span className="chat-avatar" aria-hidden="true">
                        {initialOf(patient.name)}
                      </span>
                      <span className="inbox-new__who">
                        <strong>
                          {patient.name || "Unnamed"}{" "}
                          <BlockedBadge block={blocks[patient.id]} size="sm" />
                        </strong>
                        <span>{patient.phone || "No phone"}</span>
                      </span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </BillDialogLayer>
  );
}
