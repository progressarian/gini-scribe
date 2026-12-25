import { useState } from "react";
import { Check, CircleCheck } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { qk } from "../../queries/keys";
import { requestErrorOf } from "../billing/format";

export default function SideEffectResolve({ sideEffectId, conversationId, resolved }) {
  const queryClient = useQueryClient();
  const [done, setDone] = useState(resolved);
  const change = useMutation({
    mutationFn: (status) => api.patch(`/api/side-effects/${sideEffectId}`, { status }),
    onSuccess: async (_, status) => {
      setDone(status === "resolved");
      queryClient.invalidateQueries({ queryKey: ["side-effects"] });
      await queryClient.refetchQueries({
        queryKey: qk.messages.conversationMessages(conversationId),
      });
    },
  });
  return (
    <div className="inbox-resolve">
      {done ? (
        <span className="inbox-resolve__done">
          <CircleCheck size={13} aria-hidden="true" /> Resolved
        </span>
      ) : null}
      <button
        type="button"
        className="station-bar-btn"
        disabled={change.isPending}
        onClick={() => change.mutate(done ? "active" : "resolved")}
      >
        {done ? null : <Check size={13} aria-hidden="true" />}
        {change.isPending ? "Saving…" : done ? "Re-open" : "Mark resolved"}
      </button>
      {change.isError ? (
        <p role="alert">{requestErrorOf(change.error, "Could not save. Try again.")}</p>
      ) : null}
    </div>
  );
}
