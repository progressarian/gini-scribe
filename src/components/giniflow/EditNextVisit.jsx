import { useEffect, useState } from "react";
import { useSaveEditNextVisit } from "../../queries/hooks/useGiniflowMo";
import NextVisitPicker from "./NextVisitPicker";

export default function EditNextVisit({ visitId, fromDate, saved, onToast }) {
  const save = useSaveEditNextVisit(visitId);
  const [value, setValue] = useState(saved);

  useEffect(() => {
    setValue(saved);
  }, [visitId]);

  const send = (next) => {
    setValue(next);
    save.mutate(
      {
        nextVisitDate: next.date || null,
        nextVisitInterval: next.interval || null,
        labAtGini: next.labAtGini ?? null,
        labTestDate: next.labAtGini ? next.labTestDate || null : null,
      },
      { onError: (e) => onToast?.(e?.response?.data?.error || "The next visit was not saved") },
    );
  };

  const change = (next) => send({ ...value, ...next });

  return (
    <div className="dp-sec">
      <div className="dp-sec-title">
        📅 Next visit {save.isPending ? "· saving…" : save.isSuccess ? "· saved" : ""}
      </div>
      <NextVisitPicker
        visitId={visitId}
        fromDate={fromDate}
        interval={value?.interval || ""}
        date={value?.date || ""}
        required
        onChange={change}
        labPlan={{ labAtGini: value?.labAtGini ?? null, labTestDate: value?.labTestDate || "" }}
        onLabPlanChange={change}
      />
    </div>
  );
}
