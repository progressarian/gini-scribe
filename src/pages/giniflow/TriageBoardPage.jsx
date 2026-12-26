import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  useTriageDay,
  useTriageStaff,
  useSetCategory,
  useAssignVisit,
  useRerunTriage,
} from "../../queries/hooks/useGiniflowTriage";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import usePatientStore from "../../stores/patientStore.js";
import useAuthStore from "../../stores/authStore.js";
import { PAGE_CAPABILITIES } from "../../config/routes.js";
import { hasAnyCapability } from "../../../shared/permissions.js";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  ListFilter,
  RefreshCw,
  SearchX,
  Settings2,
  Upload,
  Workflow,
  X,
} from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import StationDateFilter from "../../components/giniflow/StationDateFilter";
import { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import SearchBox from "../../components/ui/SearchBox";
import PipelineBar from "./triage/PipelineBar";
import TriageColumn from "./triage/TriageColumn";
import AssignMenu, { rxMosForDoctor } from "./triage/AssignMenu";
import UploadDialog from "./triage/UploadDialog";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "../../styles/giniflow-triage.css";

// The coordinator's pre-OPD board — docs/gini-flow/18-TRIAGE-BOARD-PLAN.md.
//
// Every other Gini Flow screen works the patient who is in the building. This
// one works the day BEFORE they arrive, which is why it opens on tomorrow: are
// the reports in, what do the numbers say, who should see them, and who is
// going to be a problem at 9am.
//
// It is also the only writer of `giniflow_visits.category`, the column the
// board's dot, the consultant's chip and the MO's "can I close this patient
// without the doctor" rule all read.

const istDay = (offsetDays = 0) =>
  new Date(Date.now() + 5.5 * 3600 * 1000 + offsetDays * 86400 * 1000).toISOString().slice(0, 10);

const longDate = (date) =>
  new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export default function TriageBoardPage() {
  const navigate = useNavigate();
  const { loadPatientDB } = usePatientStore();
  const { currentDoctor } = useAuthStore();
  const canOpenVisit = hasAnyCapability(currentDoctor, PAGE_CAPABILITIES["/visit"]);

  // Today. The screen was built as a pre-OPD board — categorise and assign the
  // evening before, which is what 18-TRIAGE-BOARD-PLAN.md §3.2b describes and
  // why the worker pre-builds tomorrow's visit rows. It opened on tomorrow for
  // that reason.
  //
  // Changed on request: the floor reads it during the day too, and opening on a
  // list whose bloods have not come back yet shows every patient in "No
  // reports". "Tomorrow" is one tap away on the rail, and the heading names
  // whichever day is on screen, so nothing is ambiguous.
  const [date, setDate] = useState(() => istDay(0));
  const [filter, setFilter] = useState(null);
  const [mosExpanded, setMosExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [assigning, setAssigning] = useState(null);
  const [uploading, setUploading] = useState(null);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  useGiniflowLive({ date, paused: !!assigning || !!uploading });
  const { data, error, isError, isFetching, isPlaceholderData, refetch } = useTriageDay(date, {
    filter,
    q: debounced,
  });
  const { data: staffData } = useTriageStaff(date);
  const setCategory = useSetCategory();
  const assignVisit = useAssignVisit();
  const rerun = useRerunTriage();

  const staff = staffData?.staff || [];
  const columns = data?.columns || [];
  const allCards = useMemo(
    () => [...columns.flatMap((c) => c.cards), ...(data?.uncategorised || [])],
    [columns, data],
  );

  // Kept in sync with whatever the server just returned, so the open dialog
  // shows the assignment a poll landed rather than the one it opened with.
  const openCard = assigning ? allCards.find((c) => c.visitId === assigning) || null : null;

  const saving = setCategory.isPending || assignVisit.isPending;

  const onSave = async ({ category, sdId, doctorId: docId, rxMoId }) => {
    const card = openCard;
    if (!card) return;
    try {
      if (category !== card.category) {
        await setCategory.mutateAsync({ visitId: card.visitId, category });
      }
      let billing = null;
      if (sdId !== card.assignment.sdId || docId !== card.assignment.doctorId) {
        const saved = await assignVisit.mutateAsync({
          visitId: card.visitId,
          assignedSdId: sdId ?? null,
          ...(docId !== card.assignment.doctorId ? { assignedDoctorId: docId ?? null } : {}),
        });
        billing = saved?.assignment?.billing ?? null;
      }
      if (rxMoId !== (card.assignment.rxMoId ?? null)) {
        await assignVisit.mutateAsync({ visitId: card.visitId, rxMoId: rxMoId ?? null });
      }
      setAssigning(null);
      setToast(
        billing?.change_id
          ? `${card.name} updated — the Billing Counter will settle the fee difference`
          : billing?.draft
            ? `${card.name} updated — the draft bill now carries the new consultant's fee`
            : `${card.name} updated`,
      );
    } catch (e) {
      setToast(e.response?.data?.error || "Could not save that");
    }
  };

  const rxMosFor = (card) => rxMosForDoctor(staff, card.assignment.doctorId);

  const onPickRxMo = async (card, rxMoId) => {
    try {
      await assignVisit.mutateAsync({ visitId: card.visitId, rxMoId });
      const name = staff.find((p) => p.id === rxMoId)?.shortName;
      setToast(
        rxMoId
          ? `${name || "The MO"} will write ${card.name}'s prescription`
          : `MO removed from ${card.name}`,
      );
    } catch (e) {
      setToast(e.response?.data?.error || "Could not assign the MO — nothing changed");
    }
  };

  const onReset = async () => {
    if (!openCard) return;
    try {
      const r = await setCategory.mutateAsync({ visitId: openCard.visitId, category: null });
      setAssigning(null);
      setToast(`${openCard.name} handed back to the engine — now ${r.category || "uncategorised"}`);
    } catch (e) {
      setToast(e.response?.data?.error || "Could not reset that");
    }
  };

  const openPatient = (card) => {
    loadPatientDB({
      id: card.patientId,
      name: card.name,
      file_no: card.fileNo,
      age: card.age,
      sex: card.sex,
    });
    navigate("/visit");
  };

  const rerunEngine = async () => {
    try {
      const r = await rerun.mutateAsync(date);
      setToast(
        r.updated
          ? `${r.updated} of ${r.considered} re-categorised`
          : "Nothing changed — every patient is already in the right column",
      );
    } catch {
      setToast("Could not re-run the engine");
    }
  };

  const totals = data?.totals || {};
  const steps = data?.steps || [];
  const uncategorised = data?.uncategorised || [];
  const isToday = date === istDay(0);
  const isTomorrow = date === istDay(1);
  const clearFilters = () => {
    setFilter(null);
    setSearch("");
  };
  const filtering = !!filter || debounced.trim().length >= 2;

  // Only a transient state — the sweep gives everyone a category, `no_reports`
  // included — but a patient the engine could not place must never silently
  // vanish from the day.
  const shownColumns = uncategorised.length
    ? [
        ...columns,
        {
          key: "uncategorised",
          short: "Not categorised yet",
          label: "Not categorised yet",
          lead: "Waiting for the engine — or for you",
          tone: "none",
          count: uncategorised.length,
          cards: uncategorised,
        },
      ]
    : columns;

  return (
    <div className="gf lab-room gf-triage">
      <StationBar
        icon={<Ico as={ListFilter} size={16} />}
        title="Triage"
        sub={longDate(date)}
        failed={isError}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label="Search this day's patients"
              placeholder="Search name or file no"
              alwaysOpen
            />
            <StationDateFilter
              today={date}
              latest={null}
              onDate={setDate}
              label="Triage date"
              inline
            />
            <div className="tri-days" role="group" aria-label="Quick dates">
              <button
                type="button"
                className={isToday ? "on" : ""}
                aria-pressed={isToday}
                onClick={() => setDate(istDay(0))}
              >
                Today
              </button>
              <button
                type="button"
                className={isTomorrow ? "on" : ""}
                aria-pressed={isTomorrow}
                onClick={() => setDate(istDay(1))}
              >
                Tomorrow
              </button>
            </div>
          </>
        }
      >
        <Link className="station-bar-btn" to="/giniflow/manager">
          <Ico as={Workflow} /> Floor board
        </Link>
      </StationBar>

      <div className="tri-main lab-queue" aria-busy={isFetching}>
        {isError && !data ? (
          <LoadFailed title="Unable to load the triage board" error={error} onRetry={refetch} />
        ) : !data ? (
          <div className="lab-stage">
            <LoadingRows label="Building the day…" type="table" rows={8} />
          </div>
        ) : (
          <>
            <PipelineBar
              steps={steps}
              active={filter}
              onSelect={setFilter}
              total={data.pipeline?.total ?? 0}
            />

            <div className="tri-toolbar">
              <div className="tri-summary" role="status">
                <span>
                  {filtering ? (
                    <>
                      Showing <strong>{totals.shown ?? 0}</strong> of {totals.total ?? 0} patients
                    </>
                  ) : (
                    <>
                      <strong>{totals.total ?? 0}</strong> patient{totals.total === 1 ? "" : "s"}
                    </>
                  )}
                </span>
                <span>
                  <strong>{totals.uncategorised ?? 0}</strong> to categorise
                </span>
                <span>
                  <strong>{totals.unassigned ?? 0}</strong> unassigned
                </span>
                {totals.coordinatorSet ? (
                  <span>
                    <strong>{totals.coordinatorSet}</strong> set by hand
                  </span>
                ) : null}
                {filtering && (
                  <button type="button" className="tri-btn tri-btn--sm" onClick={clearFilters}>
                    <Ico as={X} size={12} /> Clear filters
                  </button>
                )}
              </div>

              <div className="tri-tools">
                <button
                  type="button"
                  className="tri-btn"
                  aria-pressed={mosExpanded}
                  title={
                    mosExpanded
                      ? "Show each card's Rx MO names on one scrolling line"
                      : "Show every Rx MO name on every card"
                  }
                  onClick={() => setMosExpanded((shown) => !shown)}
                >
                  <Ico as={mosExpanded ? ChevronsDownUp : ChevronsUpDown} size={13} />
                  {mosExpanded ? "Compact" : "Expand all"}
                </button>
                <button
                  type="button"
                  className="tri-btn"
                  onClick={() => refetch()}
                  disabled={isFetching}
                >
                  <Ico as={RefreshCw} size={13} /> {isFetching ? "Refreshing…" : "Refresh"}
                </button>
                <button
                  type="button"
                  className="tri-btn"
                  onClick={rerunEngine}
                  disabled={rerun.isPending}
                  title="Re-read every patient's HbA1c and re-sort the columns. Patients you set by hand are left alone."
                >
                  <Ico as={Settings2} size={13} />{" "}
                  {rerun.isPending ? "Re-running…" : "Re-run engine"}
                </button>
                <button
                  type="button"
                  className="tri-btn"
                  disabled
                  title="Off for now. Reports do not carry a file number we can match on, and a name is not an identifier. Upload from the patient's own card instead — that path knows whose report it is."
                  onClick={() => setUploading({ global: true })}
                >
                  <Ico as={Upload} size={13} /> Upload reports
                </button>
              </div>
            </div>

            {filtering && !totals.shown ? (
              <LabEmpty
                icon={SearchX}
                title="No patients found"
                action={{ label: "Clear filters", onClick: clearFilters }}
              >
                No patient on this day matches this search and these filters.
              </LabEmpty>
            ) : (
              <div
                className={`tri-board${isPlaceholderData ? " is-stale" : ""}${mosExpanded ? " is-expanded" : ""}`}
              >
                {shownColumns.map((column) => (
                  <TriageColumn
                    key={column.key}
                    column={column}
                    filtering={filtering}
                    busyId={saving ? assigning || assignVisit.variables?.visitId || null : null}
                    rxMosFor={rxMosFor}
                    onPickRxMo={onPickRxMo}
                    onAssign={(card) => setAssigning(card.visitId)}
                    onUpload={(card) => setUploading({ card })}
                    onOpen={canOpenVisit ? openPatient : undefined}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {openCard && (
        <AssignMenu
          card={openCard}
          staff={staff}
          saving={saving}
          onClose={() => setAssigning(null)}
          onSave={onSave}
          onReset={onReset}
        />
      )}
      {uploading && (
        <UploadDialog
          card={uploading.card || null}
          cards={allCards}
          onClose={() => setUploading(null)}
          onSaved={(name) => {
            setUploading(null);
            setToast(`Report saved for ${name} — re-run the engine to re-sort them`);
            refetch();
          }}
        />
      )}
      {toast && (
        <div className="toast show" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
