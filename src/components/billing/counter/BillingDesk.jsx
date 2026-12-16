import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import {
  useCounterPatients,
  useDeposit,
  useDiscardBillEdit,
  useDiscardDraft,
  useOpenDraft,
  usePatientSchemeList,
  useRereadBill,
  useSaveDraft,
  useVisitBills,
  useVisitNotBilled,
  useVisitNotPriced,
  useVisitOrderedTests,
  useVisitRepeatRequests,
} from "../../../queries/hooks/useBilling";
import PatientList, { counterRows } from "./PatientList";
import PatientHeader, { BillOpening } from "./PatientHeader";
import PreviousBills from "./PreviousBills";
import AllBillsFinal from "./AllBillsFinal";
import BillLinesTable from "./BillLinesTable";
import PaidAtReception from "./PaidAtReception";
import NotPricedTests from "./NotPricedTests";
import OrderedNotBilledTests from "./OrderedNotBilledTests";
import RepeatOrderedTests from "./RepeatOrderedTests";
import TestsDueOnBill from "./TestsDueOnBill";
import AddItems from "./AddItems";
import ConsultationSuggestion from "./ConsultationSuggestion";
import ConsultantChange from "./ConsultantChange";
import LabCaseTests from "./LabCaseTests";
import HealthrayBillLines from "./HealthrayBillLines";
import ScannedReportLines from "./ScannedReportLines";
import DiscountCodeBox from "./DiscountCodeBox";
import TotalsAndPayment from "./TotalsAndPayment";
import BillActions from "./BillActions";
import MembershipBox from "./MembershipBox";
import MembershipsPanel from "./MembershipsPanel";
import PriceChanges from "./PriceChanges";
import BillRefunds from "./BillRefunds";
import DepositPanel from "./DepositPanel";
import DuesList from "./DuesList";
import LabSiteControl from "../../giniflow/LabSiteControl";
import EarlierDues from "./EarlierDues";
import ShiftPanel from "./ShiftPanel";
import CounterDate, { PastDayBanner } from "./CounterDate";
import RefundsBoard from "./RefundsBoard";
import DeskRequestsInbox from "../DeskRequestsInbox";
import PharmacyBillsPanel from "./PharmacyBillsPanel";
import PharmacyCreditNotes from "./PharmacyCreditNotes";
import PharmacyDue from "./PharmacyDue";
import LeaveDraftDialog from "./LeaveDraftDialog";
import { dropStaleForms, useSavedForm } from "./useSavedForm";
import { BILL_FORM, BILL_FORM_PREFIX, SHIFT_FORM_PREFIX, billFormKey } from "./counterForm";
import { errorOf } from "../format";
import "../../../styles/giniflow-station.css";
import "../../../pages/billing/billingCounter.css";

export const DESK_TABS = {
  bill: { key: "bill", label: "Bill", tabId: "bc-tab-bill", panelId: "bc-panel-bill" },
  dues: { key: "dues", label: "Dues", tabId: "bc-tab-dues", panelId: "bc-panel-dues" },
  shift: { key: "shift", label: "Shift", tabId: "bc-tab-shift", panelId: "bc-panel-shift" },
  refunds: {
    key: "refunds",
    label: "Refunds",
    tabId: "bc-tab-refunds",
    panelId: "bc-panel-refunds",
  },
  memberships: {
    key: "memberships",
    label: "Memberships",
    tabId: "bc-tab-memberships",
    panelId: "bc-panel-memberships",
  },
  requests: {
    key: "requests",
    label: "Requests",
    tabId: "bc-tab-requests",
    panelId: "bc-panel-requests",
  },
  pharmacy: {
    key: "pharmacy",
    label: "Pharmacy bills",
    tabId: "bc-tab-pharmacy",
    panelId: "bc-panel-pharmacy",
  },
};

const LIST_WIDTH = { min: 220, max: 560, initial: 300, step: 16, key: "billing.counter.listWidth" };

const clampWidth = (value) => Math.min(LIST_WIDTH.max, Math.max(LIST_WIDTH.min, value));

function savedWidth() {
  try {
    const saved = Number(localStorage.getItem(LIST_WIDTH.key));
    return saved ? clampWidth(saved) : LIST_WIDTH.initial;
  } catch {
    return LIST_WIDTH.initial;
  }
}

function useListWidth() {
  const [width, setWidth] = useState(savedWidth);
  const change = useCallback((next) => {
    const value = clampWidth(Math.round(next));
    setWidth(value);
    try {
      localStorage.setItem(LIST_WIDTH.key, String(value));
    } catch {
      return;
    }
  }, []);
  return [width, change];
}

function Resizer({ width, onChange }) {
  const drag = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const move = (ev) => onChange(startWidth + ev.clientX - startX);
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      document.body.classList.remove("bc-resizing");
    };
    document.body.classList.add("bc-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  const keys = {
    ArrowLeft: () => onChange(width - LIST_WIDTH.step),
    ArrowRight: () => onChange(width + LIST_WIDTH.step),
    Home: () => onChange(LIST_WIDTH.min),
    End: () => onChange(LIST_WIDTH.max),
  };
  return (
    <div
      className="bc-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the patient list"
      aria-valuemin={LIST_WIDTH.min}
      aria-valuemax={LIST_WIDTH.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={drag}
      onDoubleClick={() => onChange(LIST_WIDTH.initial)}
      onKeyDown={(e) => {
        if (!keys[e.key]) return;
        e.preventDefault();
        keys[e.key]();
      }}
    >
      <span className="bc-resizer__grip" aria-hidden="true" />
    </div>
  );
}

const openedFrom = (location) => {
  const params = new URLSearchParams(location.search);
  return `${params.get("visit") ?? ""}|${params.get("bill") ?? ""}`;
};

function useLeaveGuard(bill) {
  const [baseline, setBaseline] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const saveDraft = useSaveDraft();
  const discardDraft = useDiscardDraft();
  const discardEdit = useDiscardBillEdit();
  const isDraft = bill?.status === "draft";
  const editingFinal = Boolean(bill?.editing);
  const edited = editingFinal || (isDraft && baseline !== null && bill.version !== baseline);
  const held = useRef(false);
  held.current = edited;

  useEffect(() => {
    setBaseline(bill ? bill.version : null);
  }, [bill?.id, bill?.saved_at]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      held.current && openedFrom(currentLocation) !== openedFrom(nextLocation),
  );

  useEffect(() => {
    if (blocker.state === "blocked") setLeaving({ busy: false, error: null });
  }, [blocker.state]);

  useEffect(() => {
    if (!edited) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edited]);

  const settle = (mutation, message) => async () => {
    setLeaving({ busy: true, error: null });
    try {
      if (mutation) {
        await mutation.mutateAsync({
          billId: bill.id,
          visitId: bill.visit_id,
          version: bill.version,
        });
      }
      setLeaving(null);
      blocker.proceed?.();
    } catch (e) {
      setLeaving({ busy: false, error: errorOf(e, message) });
    }
  };

  const dialog = leaving && (
    <LeaveDraftDialog
      saved={bill?.saved}
      editing={editingFinal ? bill.bill_no : null}
      busy={leaving.busy}
      error={leaving.error}
      onSave={editingFinal ? settle(null, "") : settle(saveDraft, "This draft could not be saved")}
      onDiscard={
        editingFinal
          ? settle(discardEdit, "The edit could not be discarded")
          : settle(discardDraft, "This draft could not be discarded")
      }
      onStay={() => {
        setLeaving(null);
        blocker.reset?.();
      }}
    />
  );

  const adopt = (opened) => setBaseline(opened.version);

  const followReread = (before, after) =>
    setBaseline((current) => (current === before.version ? after.version : current));

  const release = () => {
    held.current = false;
  };

  return { dialog, adopt, followReread, release };
}

function DepositOnly({ patientId }) {
  const { data } = useDeposit(patientId);
  const [open, setOpen] = useState(true);
  return (
    <div className="bc-depositonly">
      <div className="bc-empty">
        <strong>{data?.patient?.name ?? "This patient"}</strong>
        {data?.patient?.file_no ? `${data.patient.file_no} · ` : ""}No visit on the floor today, so
        there is no bill to open. Their deposit is below.
      </div>
      <DepositPanel
        key={`deposit-${patientId}`}
        patientId={patientId}
        patientName={data?.patient?.name}
        patientFileNo={data?.patient?.file_no}
        open={open}
        onToggle={() => setOpen((was) => !was)}
      />
    </div>
  );
}

function Panel({ tab, children }) {
  return (
    <div className="bc-panel" role="tabpanel" id={tab.panelId} aria-labelledby={tab.tabId}>
      {children}
    </div>
  );
}

export default function BillingDesk({
  tab,
  visitId,
  patientId,
  billId,
  sentPatient,
  onOpen,
  date = "",
  onDate = () => {},
  feeChanges = [],
  feeFocus = 0,
  arrivalBar = null,
  onFinal = () => {},
}) {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [bill, setBill] = useState(null);
  const [depositOpen, setDepositOpen] = useState(false);
  const [error, setError] = useState(null);
  const [duePatient, setDuePatient] = useState(null);
  const [fresh, setFresh] = useState(0);
  const [needsSub, setNeedsSub] = useState(false);
  const [removedDoctor, setRemovedDoctor] = useState(null);
  const [priceChanges, setPriceChanges] = useState(null);
  const [listOpen, setListOpen] = useState(!visitId && !billId);
  const [addingTo, setAddingTo] = useState(null);
  const opened = useRef(null);
  const [listWidth, setListWidth] = useListWidth();
  const form = useSavedForm(billFormKey(bill?.id), BILL_FORM);
  const leave = useLeaveGuard(bill);
  const payLater = form.value.payLater;
  const setPayLater = (on) => form.set("payLater", on);

  useEffect(() => {
    dropStaleForms(BILL_FORM_PREFIX);
    dropStaleForms(SHIFT_FORM_PREFIX);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const {
    data,
    isLoading,
    isError: listFailed,
    error: listError,
    refetch: reloadList,
  } = useCounterPatients(debounced.trim(), { date });
  const pastDay = Boolean(date) && data?.isToday === false;
  const openDraft = useOpenDraft();
  const reread = useRereadBill();
  const peek = useRereadBill();
  const peeked = useRef(null);
  const { data: visitBills } = useVisitBills(visitId);
  const { data: notPriced } = useVisitNotPriced(visitId);
  const { data: notBilled } = useVisitNotBilled(visitId);
  const { data: repeats } = useVisitRepeatRequests(visitId);
  const { data: orderedToday } = useVisitOrderedTests(pastDay ? null : visitId);
  const { data: schemes } = usePatientSchemeList();

  const rows = useMemo(() => counterRows(data), [data]);
  const shownFeeChanges = useMemo(() => {
    const q = debounced.trim().toLowerCase();
    if (q.length < 2) return feeChanges;
    return feeChanges.filter((change) =>
      [change.patient.name, change.patient.file_no].some((v) =>
        String(v || "")
          .toLowerCase()
          .includes(q),
      ),
    );
  }, [feeChanges, debounced]);

  useEffect(() => {
    if (feeFocus) setListOpen(true);
  }, [feeFocus]);
  const selected = rows.find((row) => row.visitId === visitId) || null;
  const changed = feeChanges.find((change) => change.visit_id === visitId);
  const feePatient = changed
    ? { name: changed.patient.name, fileNo: changed.patient.file_no }
    : null;

  const pick = (id) => {
    setDuePatient(null);
    setListOpen(false);
    if (id && id === visitId && !billId) setFresh((n) => n + 1);
    onOpen(id ? { visit: id } : {});
  };

  const openEarlier = (earlierBill) => {
    setDuePatient(selected);
    onOpen({ visit: visitId, bill: earlierBill.id });
  };

  const reopenVisit = (id) => {
    setDuePatient(null);
    setFresh((n) => n + 1);
    onOpen(id ? { visit: id } : {});
  };

  const openVisitDraft = () => reopenVisit(visitId);

  const refreshBill = () => {
    if (!bill) return;
    reread.mutate(
      { billId: bill.id },
      {
        onSuccess: (found) =>
          setBill((current) =>
            current?.id === found.id && found.version >= current.version ? found : current,
          ),
      },
    );
  };

  const takePaymentOn = (due) => {
    setDuePatient({ name: due.patient.name, fileNo: due.patient.file_no });
    onOpen({ ...(due.visit_id ? { visit: due.visit_id } : {}), bill: due.bill_id });
  };

  useEffect(() => {
    if (!patientId || visitId) return;
    const match = rows.find((row) => String(row.patientId) === patientId);
    if (match) onOpen({ visit: match.visitId }, { replace: true });
  }, [patientId, visitId, rows, onOpen]);

  useEffect(() => {
    const wanted = billId ? `bill:${billId}` : visitId ? `visit:${visitId}:${fresh}` : "";
    if (!wanted) {
      opened.current = null;
      setBill(null);
      return;
    }
    if (opened.current === wanted) return;
    opened.current = wanted;
    setBill(null);
    setError(null);
    setNeedsSub(false);
    setRemovedDoctor(null);
    setPriceChanges(null);
    const handlers = {
      onSuccess: (found) => {
        if (opened.current !== wanted) return;
        setNeedsSub(Boolean(found?.needs_category));
        setRemovedDoctor(found?.removed_doctor ?? null);
        setPriceChanges(found?.price_changes ?? null);
        leave.adopt(found);
        setBill(found);
      },
      onError: (e) => {
        if (opened.current === wanted) setError(errorOf(e, "This bill could not be opened"));
      },
    };
    if (billId) reread.mutate({ billId }, handlers);
    else openDraft.mutate({ visitId }, handlers);
  }, [visitId, billId, fresh]);

  useEffect(() => {
    if (bill || billId || !visitId || !openDraft.isPending) return;
    const wanted = opened.current;
    if (!wanted || peeked.current === wanted) return;
    const draft = (visitBills || []).find((b) => b.status === "draft" && b.bill_type === "invoice");
    if (!draft) return;
    peeked.current = wanted;
    peek.mutate(
      { billId: draft.id },
      {
        onSuccess: (found) => {
          if (opened.current === wanted) setBill((current) => current ?? found);
        },
      },
    );
  }, [visitBills, bill, billId, visitId, openDraft.isPending]);

  useEffect(() => {
    if (!bill || bill.status !== "draft" || reread.isPending) return;
    const listed = (visitBills || []).find((b) => b.id === bill.id);
    if (!listed || listed.version <= bill.version) return;
    reread.mutate(
      { billId: bill.id },
      {
        onSuccess: (found) => {
          if (bill.id === found.id && found.version >= bill.version) {
            leave.followReread(bill, found);
          }
          setBill((current) =>
            current?.id === found.id && found.version >= current.version ? found : current,
          );
        },
      },
    );
  }, [visitBills]);

  const earlier = (visitBills || []).filter((b) => b.id !== bill?.id);
  const newerDraft = bill && bill.status !== "draft" && earlier.some((b) => b.status === "draft");
  const startAgain = bill?.status === "cancelled" && !newerDraft;
  const finalBills = earlier.filter((b) => b.bill_type === "invoice" && b.status === "final");
  const allFinal =
    bill?.status === "draft" &&
    !bill.lines?.length &&
    finalBills.length > 0 &&
    selected?.group !== "toBill" &&
    addingTo !== bill.id;
  const needsCategory = needsSub && !bill?.category;
  const missing =
    Boolean(patientId) &&
    !visitId &&
    !billId &&
    !isLoading &&
    !debounced.trim() &&
    !rows.some((row) => String(row.patientId) === patientId);
  const showList = tab === DESK_TABS.bill.key;

  return (
    <div
      className={`bc-layout${showList ? "" : " bc-layout--solo"}`}
      style={{ "--bc-list": `${listWidth}px` }}
    >
      {leave.dialog}
      {showList ? (
        <>
          <aside
            className="bc-list"
            aria-label={pastDay ? "Patients on this day" : "Today's patients"}
          >
            <div className="bc-list__head">
              <div className="bc-list__title">
                Patients<span className="bc-count">{rows.length}</span>
              </div>
              <CounterDate
                date={date}
                today={data?.today}
                firstDay={data?.firstDay}
                onDate={onDate}
              />
              <button
                type="button"
                className="bc-list__toggle"
                aria-expanded={listOpen}
                aria-controls="bc-list-panel"
                onClick={() => setListOpen((open) => !open)}
              >
                Patients · {rows.length}
                <span aria-hidden="true">{listOpen ? "▴" : "▾"}</span>
              </button>
              <input
                className="bc-list__search"
                type="search"
                value={search}
                placeholder="Search name, file no, phone…"
                aria-label={pastDay ? "Search this day's patients" : "Search today's patients"}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setListOpen(true);
                }}
              />
            </div>
            <div
              id="bc-list-panel"
              className={`bc-list__panel${listOpen ? "" : " bc-list__panel--shut"}`}
            >
              {pastDay && <PastDayBanner date={date} onToday={() => onDate("")} />}
              {listFailed && !data ? (
                <div className="bc-err" role="alert">
                  {errorOf(listError, "Could not load the patient list")}{" "}
                  <button type="button" className="bc-linkbtn" onClick={() => reloadList()}>
                    Try again
                  </button>
                </div>
              ) : null}
              <PatientList
                data={data}
                pastDay={pastDay}
                isLoading={isLoading && !listFailed}
                visitId={visitId}
                searching={debounced.trim().length >= 2}
                onPick={pick}
                feeChanges={shownFeeChanges}
                feeFocus={feeFocus}
              />
            </div>
          </aside>

          <Resizer width={listWidth} onChange={setListWidth} />
        </>
      ) : null}

      <div className="bc-main">
        <div className="bc-detail">
          {tab === DESK_TABS.bill.key && (
            <Panel tab={DESK_TABS.bill}>
              {missing && <DepositOnly patientId={Number(patientId)} />}
              {!visitId && !billId && !missing && (
                <div className="bc-empty">
                  <strong>No patient chosen</strong>
                  Pick a patient from the list to open their bill.
                </div>
              )}
              {error && <div className="bc-err">{error}</div>}
              {(visitId || billId) && !bill && !error && (
                <BillOpening
                  patient={selected || duePatient || feePatient || sentPatient}
                  onClose={() => pick(null)}
                />
              )}
              {newerDraft && (
                <div className="bc-hint" role="status">
                  A new draft bill is open on this visit.{" "}
                  <button type="button" className="st-btn st-btn-blu" onClick={openVisitDraft}>
                    Open the new draft bill
                  </button>
                </div>
              )}
              {startAgain && (
                <div className="bc-hint" role="status">
                  This bill was cancelled.{" "}
                  <button type="button" className="st-btn st-btn-blu" onClick={openVisitDraft}>
                    Start a new bill for this visit
                  </button>
                </div>
              )}
              {bill && (
                <PriceChanges changes={priceChanges} onDismiss={() => setPriceChanges(null)} />
              )}
              {bill && removedDoctor && (
                <div className="bc-hint" role="status">
                  {removedDoctor.name} was removed, so this visit has no consultation fee.
                </div>
              )}
              {bill && (
                <>
                  <EarlierDues
                    patientId={bill.patient_id}
                    visitId={visitId}
                    billId={bill.id}
                    onTakePayment={takePaymentOn}
                  />
                  <PharmacyDue patientId={bill.patient_id} />
                  <PatientHeader
                    patient={selected || duePatient || feePatient || sentPatient}
                    bill={bill}
                    needsCategory={needsCategory}
                    suggestions={bill.suggestions}
                    onBill={setBill}
                    onClose={() => pick(null)}
                    form={form}
                    onDeposit={() => {
                      setDepositOpen(true);
                      requestAnimationFrame(() =>
                        document
                          .getElementById("bc-deposit")
                          ?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
                      );
                    }}
                  />
                  {arrivalBar}
                  <div className="bc-bill">
                    <div className="bc-bill__work">
                      {visitId && (
                        <ConsultantChange
                          key={`cc-${visitId}`}
                          visitId={visitId}
                          patient={selected || duePatient || feePatient || sentPatient}
                          onSettled={openVisitDraft}
                        />
                      )}
                      <PreviousBills bills={earlier} onOpen={openEarlier} />
                      {allFinal && (
                        <AllBillsFinal bills={finalBills} onAddItems={() => setAddingTo(bill.id)} />
                      )}
                      {!pastDay && <TestsDueOnBill bill={bill} />}
                      {!allFinal && (
                        <>
                          <BillLinesTable bill={bill} onBill={setBill} form={form} />
                          {bill.visit_id && !pastDay && (
                            <LabSiteControl visitId={bill.visit_id} card />
                          )}
                          <AddItems bill={bill} onBill={setBill} form={form} />
                          <ConsultationSuggestion
                            key={bill.id}
                            bill={bill}
                            onBill={setBill}
                            needsCategory={needsCategory}
                          />
                          <LabCaseTests
                            key={`lab-${bill.id}`}
                            bill={bill}
                            onBill={setBill}
                            needsCategory={needsCategory}
                          />
                          <HealthrayBillLines key={`hr-${bill.id}`} bill={bill} onBill={setBill} />
                          <ScannedReportLines
                            key={`scan-${bill.id}`}
                            bill={bill}
                            onBill={setBill}
                          />
                          <NotPricedTests tests={notPriced} />
                          <OrderedNotBilledTests
                            tests={notBilled}
                            ordered={orderedToday}
                            patientName={
                              (selected || duePatient || feePatient || sentPatient)?.name
                            }
                            onChanged={refreshBill}
                          />
                          <RepeatOrderedTests requests={repeats} bill={bill} onBill={setBill} />
                          <PaidAtReception bill={bill} onChanged={refreshBill} />
                        </>
                      )}
                    </div>
                    <div className="bc-bill__summary">
                      {!allFinal && (
                        <>
                          <TotalsAndPayment
                            bill={bill}
                            patient={selected || duePatient || feePatient || sentPatient}
                            onBill={setBill}
                            schemes={schemes || []}
                            payLater={payLater}
                            onPayLater={setPayLater}
                            needsCategory={needsCategory}
                            opening={openDraft.isPending}
                            onPricesChanged={() => reopenVisit(bill.visit_id)}
                            stillOnFloor={
                              !pastDay &&
                              !!selected &&
                              !["dispensed", "exited"].includes(selected.status)
                            }
                            form={form}
                            onFinal={onFinal}
                            afterSummary={
                              <DiscountCodeBox
                                bill={bill}
                                onBill={setBill}
                                form={form}
                                patient={selected || duePatient || feePatient || sentPatient}
                              />
                            }
                          />
                          <MembershipBox bill={bill} onBill={setBill} />
                          <BillActions
                            bill={bill}
                            onBill={setBill}
                            onDeleted={() => {
                              leave.release();
                              setBill(null);
                              pick(null);
                            }}
                            onRefunded={refreshBill}
                            onPricesChanged={() => reopenVisit(bill.visit_id)}
                            patientName={
                              (selected || duePatient || feePatient || sentPatient)?.name
                            }
                            schemes={schemes || []}
                            needsCategory={needsCategory}
                            opening={openDraft.isPending}
                            form={form}
                            onFinal={onFinal}
                            stillOnFloor={
                              !pastDay &&
                              !!selected &&
                              !["dispensed", "exited"].includes(selected.status)
                            }
                          />
                          <BillRefunds bill={bill} onRefunded={refreshBill} />
                        </>
                      )}
                      <PharmacyCreditNotes patientId={bill.patient_id} />
                      <DepositPanel
                        key={`deposit-${bill.patient_id}`}
                        patientId={bill.patient_id}
                        patientName={(selected || duePatient || feePatient || sentPatient)?.name}
                        patientFileNo={
                          (selected || duePatient || feePatient || sentPatient)?.fileNo
                        }
                        open={depositOpen}
                        onToggle={() => setDepositOpen((was) => !was)}
                      />
                    </div>
                  </div>
                </>
              )}
            </Panel>
          )}

          {tab === DESK_TABS.dues.key && (
            <Panel tab={DESK_TABS.dues}>
              <DuesList onTakePayment={takePaymentOn} />
            </Panel>
          )}

          {tab === DESK_TABS.shift.key && (
            <Panel tab={DESK_TABS.shift}>
              <ShiftPanel />
            </Panel>
          )}

          {tab === DESK_TABS.refunds.key && (
            <Panel tab={DESK_TABS.refunds}>
              <RefundsBoard onOpen={takePaymentOn} />
            </Panel>
          )}

          {tab === DESK_TABS.memberships.key && (
            <Panel tab={DESK_TABS.memberships}>
              <MembershipsPanel />
            </Panel>
          )}

          {tab === DESK_TABS.pharmacy.key && (
            <Panel tab={DESK_TABS.pharmacy}>
              <PharmacyBillsPanel />
            </Panel>
          )}

          {tab === DESK_TABS.requests.key && (
            <Panel tab={DESK_TABS.requests}>
              <DeskRequestsInbox param="kind" live={false} defaultStatus="pending" />
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
