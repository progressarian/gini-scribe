import { ArrowRight, Check, ClipboardCheck, ClipboardList, Microscope, X } from "lucide-react";
import Ico from "../../../components/giniflow/Ico";
import { PANEL_ICONS } from "./testPanelIcons";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  useTestPanels,
  useOrderTests,
  useRemoveOrderedTest,
  useRescheduleOrder,
  useSaveOrderNote,
} from "../../../queries/hooks/useGiniflowPrescription";
import { VoiceButton } from "../../../components/giniflow/VoiceInput";
import OrderedTests from "../../../components/giniflow/OrderedTests";
import TestOrderDialog from "../../../components/giniflow/TestOrderDialog";
import TeamNoteInput from "../../../components/giniflow/TeamNoteInput";
import RepeatOrderWarning, { TodayTag } from "../../../components/giniflow/RepeatOrderWarning";
import { clearDraftField, CONSULT_AUTOSAVE_MS, writeDraftField } from "../../../lib/consultDraft";
import {
  buildTestIndex,
  isSearching,
  monthLabel,
  MIN_SEARCH_LENGTH,
  pickPopular,
  searchTests,
  TEST_URGENCY,
} from "./testSearch";

// Tests — gini-doctor-final.html `s-tests`.
//
// Straight reuse of the MO station's ordering: same panels, same catalog, same
// `orderTests` service. Two stations offering different tests would be two
// answers to the same question.

const URGENCY = TEST_URGENCY;

export default function TestsSection({ visitId, consult, readOnly, onToast, onUnsaved, restored }) {
  const { data } = useTestPanels(visitId);
  const orderTests = useOrderTests(visitId);
  const removeTest = useRemoveOrderedTest(visitId);
  const saveNote = useSaveOrderNote(visitId);
  const reschedule = useRescheduleOrder(visitId);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState(null);
  const [freshIds, setFreshIds] = useState([]);
  const [note, setNote] = useState("");
  // Tests typed in for THIS patient. They ride on the order and are never added
  // to the clinic list — the next patient's picker is unchanged by them.
  const [custom, setCustom] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [urgency, setUrgency] = useState("next_visit");
  const [filter, setFilter] = useState("");
  const filterRef = useRef(null);
  const [showAll, setShowAll] = useState(false);
  const appliedRestore = useRef(false);

  useEffect(() => {
    if (appliedRestore.current || !restored) return;
    appliedRestore.current = true;
    const draft = restored.tests;
    if (!draft || readOnly) return;
    setCustom(draft.custom || []);
    setSelected(new Set(draft.selected || []));
    if (draft.urgency) setUrgency(draft.urgency);
    setNote(draft.note || "");
  }, [restored, readOnly]);

  useEffect(() => {
    if (!appliedRestore.current) return;
    if (selected.size) {
      writeDraftField(visitId, "tests", { selected: [...selected], custom, urgency, note });
    } else {
      clearDraftField(visitId, "tests");
    }
  }, [selected, custom, urgency, note, visitId]);

  // A selection is not an order — it lives here until Confirm, so leaving with
  // one is work the page has to ask about.
  const picked = selected.size;
  useEffect(() => {
    onUnsaved?.("tests", picked > 0);
  }, [picked, onUnsaved]);
  useEffect(() => () => onUnsaved?.("tests", false), [onUnsaved]);

  const panels = useMemo(() => data?.panels || [], [data]);
  // Tests the MO already ordered. Shown as ordered rather than offered again —
  // ordering the same panel twice bills the patient twice.
  const alreadyOrdered = new Set((consult.orders || []).flatMap((o) => o.tests));
  const catalog = useMemo(() => data?.tests || [], [data]);
  const testIndex = useMemo(() => buildTestIndex(catalog), [catalog]);
  const deferredFilter = useDeferredValue(filter);
  const matchedTests = useMemo(
    () => searchTests(testIndex, deferredFilter),
    [testIndex, deferredFilter],
  );
  const popularNames = useMemo(() => pickPopular(catalog, panels), [catalog, panels]);
  const searching = isSearching(filter);
  const visibleTests =
    searching || showAll
      ? matchedTests
      : matchedTests.filter(
          (t) => popularNames.has(t.name) || selected.has(t.name) || alreadyOrdered.has(t.name),
        );

  const toggle = (name) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const togglePanel = (panel) =>
    setSelected((prev) => {
      const next = new Set(prev);
      const all = panel.tests.every((t) => next.has(t));
      panel.tests.forEach((t) => (all ? next.delete(t) : next.add(t)));
      return next;
    });

  const customNames = new Set(custom.map((t) => t.name));
  const allowToday = consult.isToday !== false;
  const patient = { name: consult.name, fileNo: consult.fileNo };
  const openConfirm = () => {
    setConfirmError(null);
    setConfirming(true);
  };
  const submit = () =>
    orderTests.mutate(
      {
        urgency,
        tests: [...selected].filter((n) => !customNames.has(n)),
        customTests: custom.filter((t) => selected.has(t.name)),
        note: note.trim() || undefined,
      },
      {
        onSuccess: (r) => {
          setCustom([]);
          setSelected(new Set());
          setNote("");
          setConfirming(false);
          setFreshIds((r.orders || []).map((o) => o.orderId));
          onToast(`${r.tests?.length ?? selected.size} tests ordered`);
        },
        onError: (e) => setConfirmError(e?.response?.data?.error || "Tests were not ordered"),
      },
    );

  return (
    <section className="csec" id="s-tests">
      <div className="cs-head">
        <SectionTitle icon={Microscope}>Tests to order</SectionTitle>
        <span className="cs-sub">panels or individual tests · set when they are needed</span>
        {!readOnly && (
          <div className="cs-head-r">
            {/* Dictation only: it puts the phrase in the filter box. Turning
                "order the diabetes panel" into a selection is §4b step 4. */}
            <VoiceButton
              small
              label="Voice"
              title={'Say: "Order diabetes panel for next visit" or "Add TSH today"'}
              onText={(text) => {
                setFilter(text);
                filterRef.current?.focus();
              }}
            />
          </div>
        )}
      </div>

      <OrderedTests
        orders={consult.orders}
        readOnly={readOnly}
        removeTest={removeTest}
        saveNote={saveNote}
        reschedule={reschedule}
        onToast={onToast}
        patient={patient}
        nextVisitDate={consult.nextVisitDate}
        allowToday={allowToday}
        freshIds={freshIds}
        autoSaveMs={CONSULT_AUTOSAVE_MS}
      />

      {!readOnly && (
        <>
          <div className="cn-head">When are these needed?</div>
          <div className="cp-chips">
            {URGENCY.filter((u) => allowToday || u.key !== "today").map((u) => (
              <button
                type="button"
                key={u.key}
                className={urgency === u.key ? "on" : ""}
                onClick={() => setUrgency(u.key)}
              >
                {u.label}
                {u.key === "next_visit" && consult.nextVisitDate
                  ? ` · ${monthLabel(consult.nextVisitDate)}`
                  : ""}{" "}
                <em>— {u.sub}</em>
              </button>
            ))}
          </div>

          <div className="cn-head">Quick panels</div>
          <div className="tst-panels">
            {panels.map((p) => {
              const all = p.tests.every((t) => selected.has(t));
              return (
                <button
                  type="button"
                  key={p.key}
                  className={`tst-panel${all ? " on" : ""}`}
                  onClick={() => togglePanel(p)}
                >
                  <strong>
                    <Ico as={PANEL_ICONS[p.key] || ClipboardList} /> {p.label}
                  </strong>
                  <em>{p.tests.join(" · ")}</em>
                  <span>{p.tests.length} tests</span>
                </button>
              );
            })}
          </div>

          <div className="cn-head tst-head">
            {searching ? "Matching tests" : showAll ? "All tests" : "Most used tests"}
            {!searching && (
              <button type="button" className="btn-sm" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show most used only" : `Show all ${catalog.length}`}
              </button>
            )}
          </div>
          <div className="tst-heard">
            <input
              ref={filterRef}
              type="search"
              className="cp-inp tst-filter"
              value={filter}
              placeholder="Search tests by name or purpose — e.g. TSH, kidney, lipid"
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFilter("");
              }}
              aria-label="Search tests"
            />
            {filter && (
              <span className="tst-count" aria-live="polite">
                {searching
                  ? `${visibleTests.length} of ${catalog.length} tests`
                  : `Type at least ${MIN_SEARCH_LENGTH} characters to search`}
              </span>
            )}
            {filter && (
              <button type="button" className="btn-sm" onClick={() => setFilter("")}>
                Clear
              </button>
            )}
          </div>
          {(() => {
            const typed = filter.trim();
            const known =
              catalog.some((t) => t.name.toLowerCase() === typed.toLowerCase()) ||
              custom.some((t) => t.name.toLowerCase() === typed.toLowerCase());
            if (typed.length < 2 || known) return null;
            return (
              <div className="tst-new">
                <span>“{typed}” is not in the list — order it for this patient only?</span>
                <button
                  type="button"
                  className="btn-sm on"
                  onClick={() => {
                    setCustom((prev) => [...prev, { name: typed, price: 0 }]);
                    setSelected((prev) => new Set(prev).add(typed));
                    setFilter("");
                  }}
                >
                  + Add for this patient
                </button>
              </div>
            );
          })()}
          {custom.length > 0 && (
            <div className="tst-customlist">
              {custom.map((t) => (
                <span key={t.name} className="tst-custom">
                  {t.name}
                  <button
                    type="button"
                    aria-label={`Remove ${t.name}`}
                    onClick={() => {
                      setCustom((prev) => prev.filter((c) => c.name !== t.name));
                      setSelected((prev) => {
                        const next = new Set(prev);
                        next.delete(t.name);
                        return next;
                      });
                    }}
                  >
                    <Ico as={X} size={14} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="tst-list">
            {visibleTests.map((t) => (
              <button
                type="button"
                key={t.name}
                className={`tst-chip${selected.has(t.name) ? " on" : ""}${
                  alreadyOrdered.has(t.name) ? " done" : ""
                }`}
                onClick={() => toggle(t.name)}
              >
                <span className="tst-name">
                  {t.name}
                  {alreadyOrdered.has(t.name) && (
                    <>
                      {" "}
                      <Ico as={Check} size={12} />
                    </>
                  )}
                </span>
                {/* The reason a consultant picks this test, printed rather
                      than hidden in a tooltip no tablet can show. */}
                {t.gloss && <span className="tst-gloss">{t.gloss}</span>}
                <TodayTag today={t.today} />
              </button>
            ))}
            {searching && visibleTests.length === 0 && (
              <div className="cn-empty">No test matches “{filter.trim()}”.</div>
            )}
          </div>

          {selected.size > 0 && (
            <div className="tst-picked" aria-label="Selected tests, not ordered yet">
              <span className="cn-head">Selected — not ordered yet</span>
              <div className="tst-customlist">
                {[...selected].map((name) => (
                  <span key={name} className="tst-custom">
                    {name}
                    <button
                      type="button"
                      aria-label={`Unselect ${name}`}
                      onClick={() => toggle(name)}
                    >
                      <Ico as={X} size={14} />
                    </button>
                  </span>
                ))}
                <button type="button" className="btn-sm" onClick={() => setSelected(new Set())}>
                  Clear all
                </button>
              </div>
            </div>
          )}
          {selected.size > 0 && <TeamNoteInput value={note} onChange={setNote} />}
          <RepeatOrderWarning names={[...selected]} catalog={catalog} urgency={urgency} />
          {selected.size > 0 && (
            <div className="tst-bar">
              <span>
                <Ico as={ClipboardCheck} /> <strong>{selected.size} tests selected</strong> for{" "}
                {URGENCY.find((u) => u.key === urgency).label.toLowerCase()}
                {urgency === "next_visit" && consult.nextVisitDate
                  ? ` (${monthLabel(consult.nextVisitDate)})`
                  : ""}{" "}
                —{" "}
                {urgency === "next_visit"
                  ? "goes to reception and the lab when the visit is confirmed"
                  : "goes to reception and the lab"}
                {[...selected].some((t) => alreadyOrdered.has(t))
                  ? " · some of these are already ordered"
                  : ""}
              </span>
              <button
                type="button"
                className="btn-sm on"
                disabled={orderTests.isPending}
                onClick={openConfirm}
              >
                Confirm <Ico as={ArrowRight} size={13} />
              </button>
            </div>
          )}
          <TestOrderDialog
            open={confirming && selected.size > 0}
            patient={patient}
            tests={[...selected]}
            urgency={urgency}
            allowToday={allowToday}
            nextVisitDate={consult.nextVisitDate}
            busy={orderTests.isPending}
            error={confirmError}
            onUrgency={setUrgency}
            onConfirm={submit}
            onCancel={() => setConfirming(false)}
          />
        </>
      )}
    </section>
  );
}
