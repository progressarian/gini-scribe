import {
  Activity,
  CalendarDays,
  ClipboardList,
  Droplet,
  FileText,
  FlaskConical,
  Footprints,
  NotebookPen,
  Pencil,
  Pill,
  Salad,
  Send,
  Syringe,
  Trash2,
} from "lucide-react";
import Ico from "../giniflow/Ico";
import { memo, useCallback, useState, useEffect, useMemo } from "react";
import { fmtDate, fmtDateLong, fmtDateShort, getLabVal } from "./helpers";
import ChangesPopover from "./ChangesPopover";
import { TIME_SLOTS, getTimeSlots, buildMedCardPrintHTML } from "./medCardPrint";
import { formatWhenToTake } from "../../config/medicationTimings";
import { LAB_ORDER_CHIPS } from "../../config/chips";
import VisitGoals from "./VisitGoals";
import { pickNextVisit } from "../../lib/followUp.js";
import TextArea from "../ui/TextArea.jsx";
import { doctorLabel } from "../../../shared/labOnly.js";
import { formatDate } from "../../../shared/dateFormat.js";
import DatePicker from "../DatePicker.jsx";

function openPrintWindow(html) {
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    win.focus();
    win.print();
  }, 300);
}

const URGENCY_LABEL = { urgent: "Urgent", today: "Today" };

const DX_STATUS_ICON = (status) => {
  if (!status) return { icon: "·", color: "var(--t3)" };
  const s = status.toLowerCase();
  if (s === "controlled" || s === "improving" || s === "resolved")
    return { icon: "✓", color: "var(--green)" };
  if (s === "review" || s === "uncontrolled") return { icon: "!", color: "var(--amber)" };
  return { icon: "·", color: "var(--t3)" };
};

const VisitPlan = memo(function VisitPlan({
  consultations,
  apptPlan,
  floorPlan,
  goals,
  doctorNote,
  onDoctorNoteChange,
  patient,
  doctor,
  activeDx,
  activeMeds,
  stoppedMeds,
  latestVitals,
  summary,
  labResults,
  onEndVisit,
  onAddReferral,
  onChangeFollowUp,
  onChangeFollowUpWith,
  onOpenTemplate,
  onMedCardTab,
  referrals,
  symptoms,
  conData,
  setConData,
  onPrintRx,
  printingRx,
}) {
  const latestCon = consultations[0]?.con_data;
  const tests = floorPlan?.tests?.length
    ? floorPlan.tests
    : latestCon?.investigations_to_order?.length
      ? latestCon.investigations_to_order
      : latestCon?.tests_ordered?.length
        ? latestCon.tests_ordered
        : apptPlan?.investigations_to_order || [];
  const followUp =
    floorPlan?.follow_up || pickNextVisit([latestCon?.follow_up, apptPlan?.follow_up]);
  const today = new Date().toISOString().split("T")[0];
  const hba1c = getLabVal(labResults, "HbA1c");
  const fbs = getLabVal(labResults, "FBS");

  // Ensure conData has follow_up structure — initialise via effect, never during render
  useEffect(() => {
    if (!setConData) return;
    if (!conData) {
      setConData({ follow_up: { tests_to_bring: [] } });
    } else if (!conData.follow_up) {
      setConData({ ...conData, follow_up: { tests_to_bring: [] } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // run once on mount — conData is intentionally omitted to avoid loop

  const activeConData = useMemo(() => {
    if (!conData) return { follow_up: { tests_to_bring: [] } };
    if (!conData.follow_up) return { ...conData, follow_up: { tests_to_bring: [] } };
    return conData;
  }, [conData]);

  // FOLLOW UP WITH — free-text patient instructions for the next visit
  // (fasting / tests to bring / preparations). Inline editor with save +
  // delete; persists via onChangeFollowUpWith → PATCH /visit/:id/follow-up-with.
  const followUpWith =
    floorPlan?.follow_up_with ?? (latestCon?.follow_up_with || apptPlan?.follow_up_with || "");
  const [fuwEditing, setFuwEditing] = useState(false);
  const [fuwDraft, setFuwDraft] = useState(followUpWith);
  const [fuwSaving, setFuwSaving] = useState(false);
  useEffect(() => {
    if (!fuwEditing) setFuwDraft(followUpWith);
  }, [followUpWith, fuwEditing]);
  // Backend PDF flow lives in VisitPage; keep a local fallback that no-ops
  // if the parent didn't wire onPrintRx.
  const handlePrintRx = useCallback(() => {
    if (onPrintRx) onPrintRx();
  }, [onPrintRx]);

  const handlePrintMedCard = useCallback(() => {
    const grouped = {};
    activeMeds.forEach((m, i) => {
      getTimeSlots(m).forEach((slot) => {
        if (!grouped[slot]) grouped[slot] = [];
        grouped[slot].push({ ...m, _idx: i });
      });
    });
    const slotsWithMeds = TIME_SLOTS.filter((s) => grouped[s.key]?.length > 0);
    const html = buildMedCardPrintHTML(patient, grouped, slotsWithMeds, activeMeds);
    openPrintWindow(html);
  }, [patient, activeMeds]);

  const handleSendWhatsApp = useCallback(() => {
    const lines = [`*Visit Summary — ${fmtDate(today)}*`];
    lines.push(`Patient: ${patient.name}, ${patient.age || ""}${patient.sex?.[0] || ""}`);
    lines.push(`Doctor: ${doctorLabel(doctor?.name) || "Doctor"} · Visit #${summary.totalVisits}`);
    if (activeDx.length > 0) {
      const names = activeDx.map((d) => (d.label || d.diagnosis_id).replace(/\s+/g, " "));
      lines.push(`\nDiagnoses: ${names.join(", ")}`);
    }
    if (activeMeds.length > 0) {
      lines.push(`\nMedications:`);
      activeMeds.forEach((m, i) => {
        lines.push(
          (() => {
            const wt = formatWhenToTake(m.when_to_take);
            return `${i + 1}. ${m.name}${m.dose ? " — " + m.dose : ""}${m.frequency ? " · " + m.frequency : ""}${wt ? " · " + wt : ""}${m.timing && m.timing !== wt ? " (" + m.timing + ")" : ""}`;
          })(),
        );
      });
    }
    if (tests.length > 0) {
      lines.push(
        `\nTests Ordered: ${tests.map((t) => (typeof t === "string" ? t : t.name || t.test)).join(", ")}`,
      );
    }
    if (followUp?.date) {
      lines.push(`\nFollow-up: ${fmtDateLong(followUp.date)}`);
    }
    lines.push(`\n— Gini Health`);
    const text = encodeURIComponent(lines.join("\n"));
    const phone = (patient.phone || patient.mobile || "").replace(/\D/g, "");
    const url = phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(url, "_blank");
  }, [patient, doctor, activeDx, activeMeds, tests, followUp, summary, today]);

  const handleSendReminder = useCallback(() => {
    const lines = [`*Follow-up Reminder*`];
    lines.push(`Namaste ${patient.name} ji,`);
    if (followUp?.date) {
      lines.push(`\nYour next visit is scheduled on *${fmtDateLong(followUp.date)}*.`);
    } else {
      lines.push(`\nPlease schedule your next follow-up visit.`);
    }
    lines.push(`Please bring your updated reports and medicine list.`);
    if (followUp?.notes) {
      lines.push(`\nNote: ${followUp.notes}`);
    }
    lines.push(`\nDoctor: ${doctorLabel(doctor?.name) || "Doctor"}`);
    lines.push(`\n— Gini Health\nContact: +91 8146320100`);
    const text = encodeURIComponent(lines.join("\n"));
    const phone = (patient.phone || patient.mobile || "").replace(/\D/g, "");
    const url = phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(url, "_blank");
  }, [patient, doctor, followUp]);

  // Changes: stopped meds this session
  const stoppedThisVisit = (stoppedMeds || []).filter(
    (m) => m.stopped_date && m.stopped_date.startsWith(new Date().toISOString().slice(0, 7)),
  );

  // Plan update summary — compare latest consultation's plan vs the previous one
  const planSummary = useMemo(() => {
    const latest = consultations?.[0];
    if (!latest) return null;
    const latestCon = latest.con_data || {};
    const prevCon = consultations?.[1]?.con_data || {};
    const latestTests = (latestCon.investigations_to_order || latestCon.tests_ordered || []).map(
      (t) => (typeof t === "string" ? t : t.name || t.test),
    );
    const prevTests = (prevCon.investigations_to_order || prevCon.tests_ordered || []).map((t) =>
      typeof t === "string" ? t : t.name || t.test,
    );
    const addedTests = latestTests.filter((t) => t && !prevTests.includes(t));
    const removedTests = prevTests.filter((t) => t && !latestTests.includes(t));

    const prevFU = prevCon.follow_up?.date || null;
    const latestFU = latestCon.follow_up?.date || null;
    const fuChanged = prevFU !== latestFU;

    const parts = [];
    if (addedTests.length === 1) parts.push(`${addedTests[0]} ordered`);
    else if (addedTests.length > 1) parts.push(`${addedTests.length} tests ordered`);
    if (removedTests.length > 0) parts.push(`${removedTests.length} removed`);
    if (fuChanged && latestFU) {
      parts.push(
        prevFU
          ? `follow-up ${fmtDateShort(prevFU)} → ${fmtDateShort(latestFU)}`
          : `follow-up ${fmtDateShort(latestFU)}`,
      );
    }

    const text = parts.length ? parts.join(", ") : "Plan updated";
    const date = latest.updated_at || latest.visit_date || latest.created_at;
    if (!date) return null;

    const addedDetails = addedTests.map((t) => ({ name: t, diff: ["ordered"] }));
    const changedDetails = [];
    removedTests.forEach((t) => changedDetails.push({ name: t, diff: ["ordered → —"] }));
    if (fuChanged) {
      changedDetails.push({
        name: "Follow-up",
        diff: [`${prevFU ? fmtDate(prevFU) : "—"} → ${latestFU ? fmtDate(latestFU) : "—"}`],
      });
    }
    return { text, date, added: addedDetails, changed: changedDetails };
  }, [consultations]);

  const getInitials = (name) => {
    if (!name) return "EN";
    const parts = name.replace(/^Dr\.\s*/i, "").split(" ");
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.substring(0, 2).toUpperCase();
  };

  return (
    <>
      {/* PLAN */}
      <div className="sc" id="plan">
        <div className="sch">
          <div className="sct">
            <div className="sci ic-b">
              <Ico as={NotebookPen} size={15} />
            </div>
            Plan for This Visit
            {planSummary && (
              <ChangesPopover
                date={planSummary.date}
                label={`${planSummary.text} — ${fmtDateShort(planSummary.date)}`}
                added={planSummary.added}
                changed={planSummary.changed}
              />
            )}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn" onClick={() => onOpenTemplate(null)}>
              <Ico as={ClipboardList} size={14} /> Templates
            </button>
            <button className="bx bx-p" onClick={onAddReferral}>
              + Referral
            </button>
          </div>
        </div>
        <div className="scb">
          <div className="plg">
            <div className="plc">
              <div className="plct">
                <Ico as={FlaskConical} size={14} /> Tests Ordered
              </div>
              {tests.length > 0 ? (
                tests.map((t, i) => (
                  <div key={i} className="ti">
                    <span className="ti-nm">{typeof t === "string" ? t : t.name || t.test}</span>
                    <span className={`urg ${t.urgency === "urgent" ? "u-u" : "u-n"}`}>
                      {URGENCY_LABEL[t.urgency] || "Next visit"}
                    </span>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 12, color: "var(--t3)" }}>No tests ordered</div>
              )}
            </div>
            <div className="plc">
              <div className="plct">
                <Ico as={CalendarDays} size={14} /> Tests for Next Appointment
              </div>
              {activeConData && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {/* Test Chips */}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {LAB_ORDER_CHIPS.map((test) => {
                      const isSelected = (activeConData?.follow_up?.tests_to_bring || []).includes(
                        test,
                      );
                      return (
                        <button
                          key={test}
                          onClick={() => {
                            const current = activeConData?.follow_up?.tests_to_bring || [];
                            const updated = isSelected
                              ? current.filter((t) => t !== test)
                              : [...current, test];
                            setConData((prev) => ({
                              ...prev,
                              follow_up: {
                                ...prev.follow_up,
                                tests_to_bring: updated,
                              },
                            }));
                          }}
                          style={{
                            padding: "4px 10px",
                            borderRadius: 16,
                            border: isSelected
                              ? "1px solid var(--primary)"
                              : "1px solid var(--border2)",
                            background: isSelected ? "var(--pri-lt)" : "white",
                            color: isSelected ? "var(--primary)" : "var(--t2)",
                            fontWeight: isSelected ? 600 : 500,
                            fontSize: 11,
                            cursor: "pointer",
                            transition: "all 0.15s",
                          }}
                        >
                          {test}
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected Tests Summary */}
                  {(activeConData?.follow_up?.tests_to_bring || []).length > 0 && (
                    <div
                      style={{
                        padding: 8,
                        background: "var(--pri-lt)",
                        borderRadius: 4,
                        border: "1px solid var(--pri-bd)",
                        fontSize: 11,
                      }}
                    >
                      <div style={{ fontWeight: 600, color: "var(--primary)", marginBottom: 4 }}>
                        Selected ({(activeConData?.follow_up?.tests_to_bring || []).length}):
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
                        {(activeConData?.follow_up?.tests_to_bring || []).map((t) => (
                          <span
                            key={t}
                            style={{
                              fontSize: 11,
                              background: "var(--primary)",
                              color: "white",
                              padding: "2px 6px",
                              borderRadius: 2,
                            }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Date Input */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}>
                    <label style={{ fontWeight: 600, color: "var(--t2)", flexShrink: 0 }}>
                      Due date:
                    </label>
                    <DatePicker
                      className=""
                      value={activeConData?.follow_up?.tests_due_date || ""}
                      onChange={(day) => {
                        setConData((prev) => ({
                          ...prev,
                          follow_up: {
                            ...prev.follow_up,
                            tests_due_date: day,
                          },
                        }));
                      }}
                      style={{
                        padding: "4px 8px",
                        borderRadius: 4,
                        border: "1px solid var(--border2)",
                        fontSize: 11,
                      }}
                      ariaLabel="Due date"
                      yearNav
                    />
                    {activeConData?.follow_up?.tests_due_date && (
                      <span style={{ fontSize: 11, color: "var(--green)", fontWeight: 600 }}>
                        {formatDate(activeConData.follow_up.tests_due_date)}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="plc">
              {/* Referrals */}
              {referrals.length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <div className="subsec" style={{ fontWeight: 600, marginBottom: 8 }}>
                    Referrals
                  </div>
                  {referrals.map((ref) => (
                    <div
                      key={ref.id}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 12,
                        padding: "12px",
                        background: "var(--bg)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        marginBottom: 8,
                      }}
                    >
                      <div
                        style={{
                          minWidth: 40,
                          height: 40,
                          borderRadius: 8,
                          backgroundColor: "var(--primary)",
                          color: "#ffffff",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontWeight: 600,
                          fontSize: 16,
                        }}
                      >
                        {getInitials(ref.doctor_name)}
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ fontWeight: 600, fontSize: 14, color: "var(--text)" }}>
                          {ref.doctor_name}
                        </div>
                        <div style={{ fontSize: 13, color: "var(--t3)" }}>{ref.speciality}</div>
                        {ref.reason && (
                          <div style={{ fontSize: 13, color: "var(--primary)" }}>{ref.reason}</div>
                        )}

                        {/* Status Badge (Commented Out)
                        <span
                          style={{
                            fontSize: 11,
                            padding: "2px 8px",
                            borderRadius: 10,
                            background: ref.status === "pending" ? "var(--amb-lt)" : "var(--grn-lt)",
                            color: ref.status === "pending" ? "var(--amber)" : "var(--green)",
                            fontWeight: 600,
                            textTransform: "uppercase",
                            letterSpacing: ".3px",
                            marginTop: 4,
                            alignSelf: "flex-start"
                          }}
                        >
                          {ref.status || "pending"}
                        </span>
                      */}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div
                className="addr"
                onClick={onAddReferral}
                style={{
                  marginTop: 8,
                  marginBottom: 16,
                  padding: "10px",
                  border: "1px dashed var(--border)",
                  borderRadius: 8,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  cursor: "pointer",
                }}
              >
                <span style={{ fontSize: 18, color: "var(--t3)", lineHeight: 1 }}>+</span>
                <span
                  className="addr-lbl"
                  style={{ fontSize: 13, color: "var(--primary)", fontWeight: 500 }}
                >
                  Add referral
                </span>
              </div>

              <div className="m-5" style={{ height: 16 }}></div>

              <div className="plct" style={{ fontWeight: 600, marginBottom: 12 }}>
                <Ico as={Activity} size={14} /> Lifestyle Instructions
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {latestCon?.diet_lifestyle?.length > 0 || apptPlan?.diet_lifestyle?.length > 0 ? (
                  (latestCon?.diet_lifestyle?.length > 0
                    ? latestCon.diet_lifestyle
                    : apptPlan.diet_lifestyle
                  ).map((d, i) => {
                    const text = typeof d === "string" ? d : d.instruction || JSON.stringify(d);

                    return (
                      <div
                        key={i}
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 8,
                          fontSize: 13,
                          color: "var(--t2)",
                          lineHeight: 1.6,
                        }}
                      >
                        <span>
                          {d.icon ||
                            (text.toLowerCase().includes("diet") ? (
                              <Ico as={Salad} size={15} />
                            ) : text.toLowerCase().includes("step") ? (
                              <Ico as={Footprints} size={15} />
                            ) : (
                              <Ico as={Syringe} size={15} />
                            ))}
                        </span>

                        <div dangerouslySetInnerHTML={{ __html: text }} />
                      </div>
                    );
                  })
                ) : (
                  <div style={{ fontSize: 13, color: "var(--t3)" }}>
                    No lifestyle instructions recorded
                  </div>
                )}
              </div>
            </div>
          </div>
          {/* {followUp && (
                <div style={{ marginTop: 10 }}>
                  <div className="plct">Follow-up</div>
                  <div style={{ fontSize: 12, color: "var(--t2)" }}>
                    {fmtDateLong(followUp.date) || followUp.notes || "Scheduled"}
                  </div>
                </div>
              )} */}

          <div className="subsec">Templates &amp; Patient Instructions</div>
          <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginBottom: 12 }}>
            <button className="btn" onClick={() => onOpenTemplate("insulin_titration")}>
              <Ico as={Syringe} size={14} /> Insulin Titration Guide
            </button>
            <button className="btn" onClick={() => onOpenTemplate("diet_1000kcal")}>
              <Ico as={Salad} size={14} /> 1000 kcal Diet Plan
            </button>
            <button className="btn" onClick={() => onOpenTemplate("mounjaro_guide")}>
              <Ico as={Syringe} size={14} /> Mounjaro Injection Guide
            </button>
            <button className="btn" onClick={() => onOpenTemplate("blood_sugar_log")}>
              <Ico as={Droplet} size={14} /> Blood Sugar Log Sheet
            </button>
            <button className="btn" onClick={() => onOpenTemplate("fasting_lab")}>
              <Ico as={ClipboardList} size={14} /> Fasting Lab Instructions
            </button>
          </div>
          <div className="subsec">Doctor's Note</div>
          <TextArea
            className="nf"
            value={doctorNote}
            onChange={(e) => onDoctorNoteChange(e.target.value)}
            placeholder="Add your notes for this visit..."
            style={{ marginBottom: 12 }}
          />

          {/* Follow Up With — free-text instructions for the next visit */}
          <div className="subsec" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            Follow Up With
            {!fuwEditing && followUpWith && (
              <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                <button className="btn" onClick={() => setFuwEditing(true)} title="Edit">
                  <Ico as={Pencil} size={14} /> Edit
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    if (!onChangeFollowUpWith) return;
                    if (!window.confirm("Remove the Follow Up With instructions?")) return;
                    onChangeFollowUpWith(null);
                  }}
                  title="Delete"
                >
                  <Ico as={Trash2} size={14} /> Delete
                </button>
              </span>
            )}
          </div>
          {fuwEditing ? (
            <div style={{ marginBottom: 12 }}>
              <TextArea
                className="nf"
                value={fuwDraft}
                onChange={(e) => setFuwDraft(e.target.value)}
                placeholder="e.g. Fasting sample at 8:30am. Bring HbA1c, FBG, Lipids. Omit antidiabetic medication for 24 hrs."
                rows={4}
                style={{ width: "100%" }}
                disabled={fuwSaving}
              />
              <div style={{ display: "flex", gap: 7, marginTop: 6 }}>
                <button
                  className="bx bx-g"
                  disabled={fuwSaving}
                  onClick={async () => {
                    const trimmed = (fuwDraft || "").trim();
                    if (!onChangeFollowUpWith) {
                      setFuwEditing(false);
                      return;
                    }
                    setFuwSaving(true);
                    try {
                      // onChangeFollowUpWith is async (PATCH + refetch). Await
                      // so the spinner stays visible until the parent's cache
                      // reflects the new value — otherwise the editor closes
                      // before the new text appears on screen.
                      await onChangeFollowUpWith(trimmed || null);
                      setFuwEditing(false);
                    } finally {
                      setFuwSaving(false);
                    }
                  }}
                >
                  {fuwSaving ? "Saving…" : "Save"}
                </button>
                <button
                  className="bx"
                  disabled={fuwSaving}
                  onClick={() => {
                    setFuwDraft(followUpWith);
                    setFuwEditing(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (() => {
              const v = typeof followUpWith === "string" ? followUpWith.trim() : "";
              const clean = v && !/^(null|undefined|nan)$/i.test(v) ? v : "";
              return clean;
            })() ? (
            <div
              style={{
                marginBottom: 12,
                padding: "10px 14px",
                background: "var(--amb-lt)",
                border: "1px solid var(--amb-bd)",
                borderRadius: 8,
                fontSize: 13,
                color: "var(--amber)",
                whiteSpace: "pre-line",
              }}
            >
              {followUpWith}
            </div>
          ) : (
            <div style={{ marginBottom: 12 }}>
              <button className="btn" onClick={() => setFuwEditing(true)}>
                + Add follow-up instructions
              </button>
            </div>
          )}

          <div className="subsec">Advice</div>
          {(() => {
            const v = typeof apptPlan?.advice === "string" ? apptPlan.advice.trim() : "";
            return v && !/^(null|undefined|nan)$/i.test(v) ? v : "";
          })() ? (
            <div
              style={{
                marginBottom: 12,
                padding: "10px 14px",
                background: "var(--pri-lt)",
                border: "1px solid var(--pri-bd)",
                borderRadius: 8,
                fontSize: 13,
                color: "var(--primary)",
                whiteSpace: "pre-line",
              }}
            >
              {apptPlan.advice}
            </div>
          ) : (
            <div
              style={{
                marginBottom: 12,
                padding: "10px 14px",
                background: "var(--bg)",
                border: "1px dashed var(--border)",
                borderRadius: 8,
                fontSize: 12,
                color: "var(--t3)",
                fontStyle: "italic",
              }}
            >
              No advice from prescription
            </div>
          )}

          {/* Next Visit row */}
          <div className="nv-row">
            <div>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: "var(--green)",
                  textTransform: "uppercase",
                  letterSpacing: ".5px",
                }}
              >
                Next Visit Scheduled
              </div>
              <div className="nv-date">{fmtDateLong(followUp?.date) || "No follow-up date"}</div>
              <div style={{ fontSize: 12, color: "var(--green)", marginTop: 2 }}>
                Lab tests at Gini:{" "}
                {latestCon?.follow_up?.lab_at_gini === true
                  ? `Yes · ${fmtDateLong(latestCon.follow_up.tests_due_date) || "date not set"}`
                  : "No"}
              </div>
            </div>
            <div style={{ display: "flex", gap: 7 }}>
              <button className="bx bx-g" onClick={onChangeFollowUp}>
                Change Date
              </button>
              <button className="bx bx-p" onClick={handleSendReminder}>
                Send Reminder via WhatsApp
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* CHANGES MADE THIS VISIT */}
      {(() => {
        const parentActiveMeds = activeMeds.filter(
          (m) => !m.parent_medication_id && m.visit_status !== "previous",
        );
        const newMeds = parentActiveMeds.filter(
          (m) => m.prescribed_date && m.prescribed_date.startsWith(today),
        );
        const stoppedToday = (stoppedMeds || []).filter(
          (m) => !m.parent_medication_id && m.stopped_date && m.stopped_date.startsWith(today),
        );
        const continuedMeds = parentActiveMeds.filter(
          (m) => !m.prescribed_date || !m.prescribed_date.startsWith(today),
        );

        return (
          <div className="sc" id="changes" style={{ borderColor: "var(--pri-bd)" }}>
            <div className="sch" style={{ background: "var(--pri-lt)" }}>
              <div className="sct" style={{ color: "var(--primary)" }}>
                <div className="sci" style={{ background: "var(--primary)", color: "white" }}>
                  <Ico as={Pencil} size={14} />
                </div>
                Changes Made This Visit
              </div>
              <span style={{ fontSize: 11, color: "var(--primary)", fontWeight: 600 }}>
                Auto-updates as you make changes above
              </span>
            </div>
            <div className="scb">
              <div className="chg-grid">
                {/* SYMPTOMS & CONCERNS */}
                <div>
                  <div className="chg-sec-lbl">Symptoms &amp; Concerns</div>
                  {(symptoms || []).length > 0 ? (
                    symptoms.map((sy) => {
                      const s = (sy.status || "").toLowerCase();
                      const icon =
                        s.includes("resolved") || s === "controlled"
                          ? "✓"
                          : s === "improving"
                            ? "○"
                            : s === "got worse"
                              ? "↑"
                              : s === "still present"
                                ? "·"
                                : "·";
                      const color =
                        s.includes("resolved") || s === "controlled"
                          ? "var(--green)"
                          : s === "improving"
                            ? "var(--primary)"
                            : s === "got worse"
                              ? "var(--red)"
                              : "var(--amber)";
                      return (
                        <div key={sy.id} className="chg-line">
                          <span style={{ color, marginRight: 5 }}>{icon}</span>
                          {sy.label}
                          {sy.status ? (
                            <span style={{ color: "var(--t3)" }}> — {sy.status}</span>
                          ) : null}
                        </div>
                      );
                    })
                  ) : (
                    <div className="chg-line" style={{ color: "var(--t3)" }}>
                      No symptoms recorded
                    </div>
                  )}
                </div>

                {/* DIAGNOSIS UPDATES */}
                <div>
                  <div className="chg-sec-lbl">Diagnosis Updates</div>
                  {activeDx.length > 0 ? (
                    activeDx.map((dx) => {
                      const { icon, color } = DX_STATUS_ICON(dx.status);
                      return (
                        <div key={dx.id} className="chg-line">
                          <span style={{ color, marginRight: 5 }}>{icon}</span>
                          {dx.label || dx.diagnosis_id}
                          {dx.status ? (
                            <span style={{ color: "var(--t3)" }}> — {dx.status}</span>
                          ) : null}
                        </div>
                      );
                    })
                  ) : (
                    <div className="chg-line" style={{ color: "var(--t3)" }}>
                      No diagnoses recorded
                    </div>
                  )}
                </div>

                {/* MEDICATION CHANGES */}
                <div>
                  <div className="chg-sec-lbl">Medication Changes</div>
                  {continuedMeds.length > 0 && newMeds.length === 0 && stoppedToday.length === 0 ? (
                    <div className="chg-line">
                      <span style={{ color: "var(--green)", marginRight: 5 }}>✓</span>
                      All {continuedMeds.length} med{continuedMeds.length !== 1 ? "s" : ""}{" "}
                      continued
                    </div>
                  ) : (
                    <>
                      {continuedMeds.length > 0 && (
                        <div className="chg-line">
                          <span style={{ color: "var(--green)", marginRight: 5 }}>✓</span>
                          {continuedMeds.length} med{continuedMeds.length !== 1 ? "s" : ""}{" "}
                          continued
                        </div>
                      )}
                    </>
                  )}
                  {newMeds.map((m) => (
                    <div key={m.id} className="chg-line">
                      <span style={{ color: "var(--primary)", marginRight: 5 }}>+</span>
                      {m.name}
                      {m.dose ? ` ${m.dose}` : ""} — added
                    </div>
                  ))}
                  {stoppedToday.map((m) => (
                    <div key={m.id} className="chg-line">
                      <span style={{ color: "var(--red)", marginRight: 5 }}>✗</span>
                      {m.name} — stopped
                    </div>
                  ))}
                  {activeMeds.length === 0 && stoppedToday.length === 0 && (
                    <div className="chg-line" style={{ color: "var(--t3)" }}>
                      No medications recorded
                    </div>
                  )}
                </div>

                {/* TESTS & PLAN */}
                <div>
                  <div className="chg-sec-lbl">Tests &amp; Plan</div>
                  {tests.length > 0 ? (
                    tests.map((t, i) => {
                      const name = typeof t === "string" ? t : t.name || t.test;
                      const urgent = t.urgency === "urgent";
                      return (
                        <div key={i} className="chg-line">
                          <span style={{ color: "var(--primary)", marginRight: 5 }}>+</span>
                          {name}
                          {urgent ? (
                            <span style={{ color: "var(--amber)", marginLeft: 4 }}>(urgent)</span>
                          ) : null}
                        </div>
                      );
                    })
                  ) : (
                    <div className="chg-line" style={{ color: "var(--t3)" }}>
                      No tests ordered
                    </div>
                  )}
                  {referrals?.length > 0 && (
                    <div className="chg-line">
                      <span style={{ color: "var(--teal)", marginRight: 5 }}>↗</span>
                      {referrals.length} referral{referrals.length !== 1 ? "s" : ""} added
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* GOALS for next visit */}
      <VisitGoals patientId={patient?.id} goals={goals || []} />

      {/* SUMMARY */}
      <div className="sc" id="summary">
        <div className="sch">
          <div className="sct">
            <div className="sci ic-b">
              <Ico as={FileText} size={15} />
            </div>
            Visit Summary &amp; Print
            <span
              style={{
                fontSize: 11,
                color: "var(--t3)",
                fontWeight: 400,
                marginLeft: 8,
                cursor: "default",
              }}
            >
              Generated — {fmtDateShort(today)}
            </span>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className="btn"
              onClick={handlePrintRx}
              disabled={printingRx}
              style={printingRx ? { opacity: 0.6, cursor: "wait" } : undefined}
            >
              {printingRx ? "⏳ Generating…" : "Print Rx"}
            </button>
            <button className="btn" onClick={onMedCardTab}>
              <Ico as={Pill} size={14} /> Print Med Card
            </button>
            <button className="btn" onClick={handleSendWhatsApp}>
              <Ico as={Send} size={14} /> Send via WhatsApp
            </button>
          </div>
        </div>
        <div className="scb">
          <div className="sumcard">
            <div className="sum-title">Visit Summary — {fmtDate(today)}</div>
            <div className="sum-row">
              <span className="sum-k">Patient</span>
              <span className="sum-v">
                {patient.name}, {patient.age}
                {patient.sex?.[0]} · ID: {patient.file_no || patient.id} ·{" "}
                {doctorLabel(doctor?.name) || "Doctor"}
              </span>
            </div>
            <div className="sum-row">
              <span className="sum-k">Program</span>
              <span className="sum-v">
                {summary.carePhase} · Visit #{summary.totalVisits}
              </span>
            </div>
            <div className="sum-row">
              <span className="sum-k">Diagnoses</span>
              <span className="sum-v">
                {activeDx.map((d) => `${d.label || d.diagnosis_id} (${d.status})`).join(", ") ||
                  "None"}
              </span>
            </div>
            <div className="sum-row">
              <span className="sum-k">Key Markers</span>
              <span className="sum-v">
                {[
                  hba1c && `HbA1c ${hba1c.result}%`,
                  fbs && `FPG ${fbs.result}`,
                  latestVitals?.bp_sys && `BP ${latestVitals.bp_sys}/${latestVitals.bp_dia}`,
                  latestVitals?.weight && `Weight ${latestVitals.weight}kg`,
                ]
                  .filter(Boolean)
                  .join(", ") || "—"}
              </span>
            </div>
            <div className="sum-row">
              <span className="sum-k">Medications</span>
              <span className="sum-v">
                {activeMeds
                  .filter((m) => !m.parent_medication_id && m.visit_status !== "previous")
                  .map((m) => m.name)
                  .join(" · ") || "None"}
              </span>
            </div>
            <div className="sum-acts">
              {onEndVisit && (
                <button className="btn-p" onClick={onEndVisit}>
                  ✓ Complete &amp; Save Visit
                </button>
              )}
              <button
                className="btn"
                onClick={handlePrintRx}
                disabled={printingRx}
                style={printingRx ? { opacity: 0.6, cursor: "wait" } : undefined}
              >
                {printingRx ? "⏳ Generating…" : "Print Full Prescription"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
});

export default VisitPlan;
