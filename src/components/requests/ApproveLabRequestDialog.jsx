import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import api from "../../services/api";
import { toast } from "../../stores/uiStore";
import { CalendarCheck2 } from "lucide-react";
import ConfirmModal from "../ui/ConfirmModal";
import DatePicker from "../DatePicker.jsx";
import HomeCollectionDatePicker from "../giniflow/HomeCollectionDatePicker.jsx";
import HomeCollectionDayNotice from "../giniflow/HomeCollectionDayNotice.jsx";
import { useHomeCollectionDay } from "../../queries/hooks/useHomeCollectionLoad";
import LabRequestBill from "./LabRequestBill";
import { addressOf, longDate, refreshLabAppRequests } from "./labAppRequestShared";
import "../../pages/DoctorManagementPage.css";
import "./DateChangeRequests.css";
import "./ApproveLabRequestDialog.css";
import TextArea from "../ui/TextArea.jsx";

const istToday = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

export default function ApproveLabRequestDialog({ request, onClose }) {
  const [form, setForm] = useState({
    date: request.preferred_day || "",
    note: "",
    allow_duplicate: false,
  });
  const [error, setError] = useState(null);
  const home = request.collection_type === "home";
  const quoted = request.est_total != null;
  const fileNo = request.file_no || request.patient_file_no;
  const homeDay = useHomeCollectionDay({
    date: form.date,
    patientId: request.patient_id,
    enabled: home,
  });
  const pickDay = (value) => {
    setError(null);
    setForm((f) => ({ ...f, date: value || "" }));
  };

  const approve = useMutation({
    mutationFn: (body) => api.post(`/api/lab-app-requests/${request.id}/approve`, body),
    onSuccess: (res) => {
      onClose();
      refreshLabAppRequests();
      toast(
        home
          ? `${request.patient_name}: added to Home collection for ${longDate(res.data.date)}`
          : `${request.patient_name}: lab tests approved`,
        "success",
      );
    },
    onError: (e) => {
      setError({
        message: e.response?.data?.error || "Could not approve it. Try again.",
        code: e.response?.data?.code || null,
      });
      refreshLabAppRequests();
    },
  });
  const submit = () =>
    approve.mutate({
      ...(form.date ? { date: form.date } : {}),
      ...(form.note.trim() ? { note: form.note.trim() } : {}),
      ...(form.allow_duplicate ? { allow_duplicate: true } : {}),
    });

  return (
    <ConfirmModal
      open
      icon={CalendarCheck2}
      variant="brand"
      width={520}
      title={`Approve lab tests for ${request.patient_name}`}
      message={
        <div className="docmgmt-confirmbody alr">
          <div className="alr__who">
            <span>{[fileNo || "No file no", request.phone].filter(Boolean).join(" · ")}</span>
            <span className={`dcr-type dcr-type--${request.collection_type}`}>
              {home ? "Home collection" : "At the hospital"}
            </span>
          </div>
          <LabRequestBill
            req={request}
            tag={quoted ? "Price offered in the app" : "Not quoted"}
            quoted={quoted}
          />
          {home && (
            <section className="alr__address" aria-label="Collection address">
              <strong>Collection address</strong>
              <span>{addressOf(request) || "No address given. Confirm it on the call."}</span>
            </section>
          )}
          <div className="alr__field">
            <span className="alr__label">
              Collection day {home && <span className="alr__hint">(required)</span>}
            </span>
            {home ? (
              <HomeCollectionDatePicker
                value={form.date}
                patientId={request.patient_id}
                label="Collection day"
                announce={false}
                onChange={pickDay}
              />
            ) : (
              <DatePicker
                value={form.date}
                minDate={istToday()}
                placeholder="Not chosen"
                ariaLabel="Collection day"
                onChange={pickDay}
              />
            )}
            {home && (
              <HomeCollectionDayNotice
                day={homeDay}
                fullHint="Pick another day, or reject the request."
              />
            )}
            {request.preferred_day && form.date !== request.preferred_day && (
              <p className="alr__changed">
                The patient asked for {longDate(request.preferred_day)}. Tell them about the new day
                on the call.
              </p>
            )}
            {home && (
              <p className="alr__hint">
                Approving adds the patient to Home collection for this day
                {request.visit_day && request.visit_day >= istToday()
                  ? `, on their /ghm visit of ${longDate(request.visit_day)}.`
                  : ", with an Investigation booking on /ghm."}
              </p>
            )}
          </div>
          <label className="alr__field">
            <span className="alr__label">
              Note for the patient <span className="alr__hint">(optional)</span>
            </span>
            <TextArea
              rows={2}
              maxLength={300}
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              placeholder="e.g. Please come fasting."
            />
          </label>
          {error && (
            <p className="alr__error" role="alert">
              {error.message}
            </p>
          )}
          {error?.code === "duplicate_booking" && (
            <label className="dcr-check">
              <input
                type="checkbox"
                checked={form.allow_duplicate}
                onChange={(e) => setForm((f) => ({ ...f, allow_duplicate: e.target.checked }))}
              />
              Book even if already booked
            </label>
          )}
        </div>
      }
      confirmLabel={
        home && homeDay.over ? "Approve anyway" : home ? "Approve & add to Home" : "Approve"
      }
      cancelLabel="Cancel"
      confirmDisabled={home && (!form.date || homeDay.full || homeDay.loading)}
      busy={approve.isPending}
      onConfirm={submit}
      onCancel={() => !approve.isPending && onClose()}
    />
  );
}
