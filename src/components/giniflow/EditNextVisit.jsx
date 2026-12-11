import { useEffect, useRef, useState } from "react";
import { useSaveEditNextVisit } from "../../queries/hooks/useGiniflowMo";
import NextVisitPicker from "./NextVisitPicker";

const SAVE_DELAY_MS = 700;

const bodyOf = (value) => ({
  nextVisitDate: value.date || null,
  nextVisitInterval: value.interval || null,
  labAtGini: value.labAtGini ?? null,
  labTestDate: value.labAtGini ? value.labTestDate || null : null,
  onlineConsultDate: value.onlineConsult?.date || null,
  onlineConsultNote: value.onlineConsult?.date ? value.onlineConsult.note?.trim() || null : null,
});

export default function EditNextVisit({
  visitId,
  doctor,
  fromDate,
  saved,
  onToast,
  useSave = useSaveEditNextVisit,
  title = "📅 Next visit",
  required = true,
}) {
  const save = useSave(visitId, doctor);
  const [value, setValue] = useState(saved);
  const pending = useRef(false);
  const latest = useRef(saved);
  latest.current = value;

  useEffect(() => {
    pending.current = false;
    setValue(saved);
  }, [visitId]);

  useEffect(() => {
    if (!pending.current) return undefined;
    const timer = setTimeout(() => {
      pending.current = false;
      save.mutate(bodyOf(value), {
        onError: (e) => onToast?.(e?.response?.data?.error || "The next visit was not saved"),
      });
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);

  useEffect(
    () => () => {
      if (pending.current) save.mutate(bodyOf(latest.current));
    },
    [],
  );

  const change = (next) => {
    pending.current = true;
    setValue((current) => ({ ...current, ...next }));
  };

  const status = save.isPending
    ? "· saving…"
    : save.isError
      ? "· not saved"
      : save.isSuccess
        ? "· saved"
        : "";

  return (
    <div className="dp-sec">
      <div className="dp-sec-title">
        {title} <span aria-live="polite">{status}</span>
      </div>
      <NextVisitPicker
        visitId={visitId}
        fromDate={fromDate}
        interval={value?.interval || ""}
        date={value?.date || ""}
        required={required}
        onChange={change}
        labPlan={{ labAtGini: value?.labAtGini ?? null, labTestDate: value?.labTestDate || "" }}
        onLabPlanChange={change}
        onlineConsult={value?.onlineConsult || { date: "", note: "" }}
        onOnlineConsultChange={(onlineConsult) => change({ onlineConsult })}
      />
    </div>
  );
}
