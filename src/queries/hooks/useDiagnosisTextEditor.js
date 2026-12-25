import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../services/api";
import { diagnosisLines } from "../../../shared/diagnosisText.js";

const textKey = (patientId) => ["patient-diagnosis-text", patientId];
const textUrl = (patientId) => `/api/patients/${patientId}/diagnosis-text`;

const isChanged = (draft) => !!draft && draft.text.trimEnd() !== draft.baseText.trimEnd();

const linesNotIn = (lines, text) => {
  const written = new Set(diagnosisLines(text).map((line) => line.key));
  return lines.filter((line) => !written.has(line.key)).map((line) => line.label);
};

export function useDiagnosisTextEditor(patientId) {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState({});

  const query = useQuery({
    queryKey: textKey(patientId),
    queryFn: async () => (await api.get(textUrl(patientId))).data,
    enabled: !!patientId,
  });

  const forget = useCallback(
    (id) =>
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      }),
    [],
  );

  const settle = (id, sentText, saved) =>
    setDrafts((prev) => {
      const next = { ...prev };
      if (!next[id] || next[id].text === sentText) delete next[id];
      else
        next[id] = {
          text: next[id].text,
          baseText: saved.text ?? "",
          baseVersionId: saved.version?.id ?? 0,
        };
      return next;
    });

  const mutation = useMutation({
    mutationFn: async ({ patientId: id, ...input }) => (await api.put(textUrl(id), input)).data,
    onSuccess: (saved, { patientId: id, body }) => {
      queryClient.setQueryData(textKey(id), saved);
      settle(id, body, saved);
      queryClient.invalidateQueries({ queryKey: ["giniflow"] });
    },
    onError: (_error, { patientId: id }) =>
      queryClient.invalidateQueries({ queryKey: textKey(id) }),
  });

  const data = query.data;
  const draft = drafts[patientId] ?? null;
  const savedId = data?.version?.id ?? 0;
  const text = draft ? draft.text : (data?.text ?? "");
  const dirty = isChanged(draft);
  const stale = dirty && !!data && savedId !== draft.baseVersionId;

  const setText = (value) =>
    setDrafts((prev) => {
      const current = prev[patientId] ?? { baseText: data.text, baseVersionId: savedId };
      const next = { ...prev, [patientId]: { ...current, text: value } };
      if (value === current.baseText && current.baseVersionId === savedId) delete next[patientId];
      return next;
    });

  const rebase = () =>
    setDrafts((prev) => ({
      ...prev,
      [patientId]: { text: prev[patientId].text, baseText: data.text, baseVersionId: savedId },
    }));

  const save = async () => {
    if (!dirty) return false;
    if (stale) {
      throw new Error("Someone else changed the diagnoses. Check them before saving.");
    }
    try {
      await mutation.mutateAsync({
        patientId,
        body: draft.text,
        baseText: draft.baseText,
        baseVersionId: draft.baseVersionId,
      });
    } catch (e) {
      throw new Error(e?.response?.data?.error || "Diagnoses not saved. Please try again.");
    }
    return true;
  };

  return {
    data,
    isError: query.isError,
    refetch: query.refetch,
    text,
    dirty,
    stale,
    anyUnsaved: Object.values(drafts).some(isChanged),
    removing: dirty ? linesNotIn(diagnosisLines(draft.baseText), draft.text) : [],
    missing: linesNotIn(
      (data?.missing || []).flatMap((label) => diagnosisLines(label)),
      text,
    ),
    saving: mutation.isPending,
    setText,
    rebase,
    discard: () => forget(patientId),
    save,
  };
}
