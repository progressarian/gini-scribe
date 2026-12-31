import { errorText } from "../../lib/errorText";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  LayoutDashboard,
  Repeat,
  SearchX,
  Stethoscope,
  TriangleAlert,
  User,
  Users,
} from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import StationBar from "../../components/giniflow/StationBar";
import StationTilesToggle from "../../components/giniflow/StationTilesToggle";
import StationNotice from "../../components/giniflow/StationNotice";
import StationDateFilter, {
  StationPastDayBanner,
  onDay,
} from "../../components/giniflow/StationDateFilter";
import LoadingRows from "../../components/giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import DoctorQueueRow from "../../components/giniflow/doctor/DoctorQueueRow";
import DoctorStatTiles from "../../components/giniflow/doctor/DoctorStatTiles";
import DoctorVisitRow from "../../components/giniflow/doctor/DoctorVisitRow";
import { DOCTOR_GROUPS } from "../../components/giniflow/doctor/doctorDisplay";
import { longDay } from "../../components/billing/counter/CounterDate";
import ListResizer, { useListWidth } from "../../components/ui/ListResizer";
import SearchBox from "../../components/ui/SearchBox";
import { useDoctorQueue, useStartConsult } from "../../queries/hooks/useGiniflowDoctor";
import useStationDate from "../../hooks/useStationDate";
import { useTick } from "../../lib/giniflowTime";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability, normalizeRole, ROLES } from "../../../shared/permissions";
import DoctorConsultPage from "./DoctorConsultPage";
import EarlierPrescriptions from "./EarlierPrescriptions";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "./DoctorStationPage.css";

const LIST_WIDTH = { min: 300, max: 560, initial: 370, key: "giniflow.doctor.listWidth" };

const SCOPES = [
  { key: "mine", label: "My patients", icon: User },
  { key: "all", label: "All", icon: Users },
];

const secondConsultHref = (consult) =>
  `/visit?patient=${encodeURIComponent(consult.patientId)}&appt=${encodeURIComponent(consult.appointmentId)}`;

export default function DoctorStationPage() {
  const navigate = useNavigate();
  const { visitId: activeId } = useParams();
  const leaveRef = useRef(null);
  const [listWidth, setListWidth] = useListWidth(LIST_WIDTH);
  const now = useTick();
  const doctor = useAuthStore((s) => s.currentDoctor);
  const rxMo = normalizeRole(doctor?.role) === ROLES.RX_MO;
  const canOpenBoard = hasCapability(doctor, CAPABILITIES.GINIFLOW_BOARD);
  const [scope, setScope] = useState("mine");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [toast, setToast] = useState("");
  const [tilesShown, setTilesShown] = useState(false);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const toastTimer = useRef(null);

  const toggleTiles = () => {
    if (tilesShown) setFilter("all");
    setTilesShown(!tilesShown);
  };

  const toggleGroup = (key) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  useEffect(() => {
    const id = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(id);
  }, [search]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const { date, setDate, today } = useStationDate();
  const { data, isLoading, isError, error, refetch } = useDoctorQueue({
    date,
    scope,
    q: debounced,
  });
  const startConsult = useStartConsult();

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3500);
  };

  const term = debounced.trim();
  const isShown = (key) => !!term || !collapsed.has(key);
  const groups = data?.groups || {};
  const secondConsults = (data?.secondConsults || []).filter(
    (consult) => filter === "all" || (filter === "done" && consult.seen),
  );
  const nobodyMatches =
    !!data &&
    !!term &&
    !secondConsults.length &&
    DOCTOR_GROUPS.every((g) => (filter !== "all" && filter !== g.key) || !groups[g.key]?.length);

  const leaveConsult = (action) => (leaveRef.current ? leaveRef.current(action) : action());

  const openVisit = (visitId) => {
    if (visitId !== activeId) leaveConsult(() => navigate(`/giniflow/station/doctor/${visitId}`));
  };

  const claimed = useRef(new Set());
  useEffect(() => {
    if (!activeId || !data || claimed.current.has(activeId) || startConsult.isPending) return;
    const holds = (list) => (list || []).some((card) => card.visitId === activeId);
    if (!Object.values(data.groups).some(holds)) return;
    claimed.current.add(activeId);
    if (!holds(data.groups.resultsReady)) return;
    startConsult.mutate(activeId, {
      onError: (e) =>
        showToast(e?.response?.data?.error || "Could not start — nothing was changed"),
    });
  }, [activeId, data, startConsult.isPending]);

  const startAndOpen = (card) => {
    const href = `/giniflow/station/doctor/${card.visitId}`;
    if (startConsult.isPending) return;
    startConsult.mutate(card.visitId, {
      onSuccess: () => {
        claimed.current.add(card.visitId);
        navigate(href);
      },
      onError: (e) =>
        showToast(e?.response?.data?.error || "Could not start — nothing was changed"),
    });
  };

  const open = (card, group) => {
    if (group === "resultsReady") leaveConsult(() => startAndOpen(card));
    else openVisit(card.visitId);
  };

  const renderGroup = (group) => {
    const list = groups[group.key] || [];
    const picked = filter === group.key;
    if (filter !== "all" && !picked) return null;
    if (!list.length && !picked && group.hideWhenEmpty) return null;
    const isOpen = picked || (list.length > 0 && isShown(group.key));
    return (
      <LabSection
        key={group.key}
        icon={group.icon}
        tone={group.key}
        title={group.title}
        detail={list.length || picked ? group.detail : group.empty}
        count={list.length}
        open={isOpen}
        onToggle={list.length && !picked && !term ? () => toggleGroup(group.key) : null}
      >
        {list.length ? (
          <ul className="pt-list">
            {list.map((card) => (
              <DoctorVisitRow
                key={card.visitId}
                card={card}
                group={group.key}
                now={now}
                active={card.visitId === activeId}
                onOpen={open}
                showConsultant={rxMo}
              />
            ))}
          </ul>
        ) : (
          <LabEmpty
            icon={group.icon}
            title={group.empty}
            action={{ label: "Show all", onClick: () => setFilter("all") }}
          />
        )}
      </LabSection>
    );
  };

  return (
    <div className="gf lab-room doctor-room">
      <StationNotice station="doctor" />
      <StationBar
        icon={<Ico as={Stethoscope} size={16} />}
        title={rxMo ? "MO — prescriptions" : "Consultant"}
        sub={`${rxMo ? "Your assigned patients" : "Consultant station"} · ${longDay(date || today)}`}
        failed={isError}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label={`Search patients ${onDay(date)}`}
              placeholder="Search name or file no…"
              alwaysOpen
            />
            <StationDateFilter date={date} today={today} onDate={setDate} inline />
            {!rxMo && (
              <div className="scope-toggle" role="group" aria-label="Whose patients">
                {SCOPES.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className={scope === option.key ? "on" : ""}
                    aria-pressed={scope === option.key}
                    onClick={() => setScope(option.key)}
                  >
                    <Ico as={option.icon} size={13} /> {option.label}
                  </button>
                ))}
              </div>
            )}
          </>
        }
      >
        <StationTilesToggle open={tilesShown} onToggle={toggleTiles} controls="doctor-tiles" />
        {canOpenBoard && (
          <Link
            className="station-bar-btn"
            to="/giniflow/manager"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || !leaveRef.current) return;
              e.preventDefault();
              leaveConsult(() => navigate("/giniflow/manager"));
            }}
          >
            <Ico as={LayoutDashboard} /> Board
          </Link>
        )}
      </StationBar>

      <StationPastDayBanner date={date} onToday={() => setDate("")} />
      {tilesShown && (
        <div id="doctor-tiles" className={`lab-queue doc-tiles${activeId ? " is-detail" : ""}`}>
          <DoctorStatTiles
            ready={!!data}
            loading={isLoading}
            counts={data?.counts || {}}
            filter={filter}
            onFilter={setFilter}
          />
        </div>
      )}

      <div
        className={`station-layout ld-layout${activeId ? " is-detail" : ""}`}
        style={{ "--doc-list": `${listWidth}px` }}
      >
        <section className="squeue lab-queue doc-list" aria-label="Patients">
          {isLoading && !data && (
            <div className="lab-stage">
              <LoadingRows page label="Loading your patients" rows={6} />
            </div>
          )}

          {isError && !data && (
            <LabEmpty
              icon={TriangleAlert}
              title="Unable to load your patients"
              action={{ label: "Try again", onClick: () => refetch() }}
            >
              {errorText(error)}
            </LabEmpty>
          )}

          {nobodyMatches && (
            <LabEmpty
              icon={SearchX}
              title={`Nobody matches “${term}” ${onDay(date)}`}
              action={
                filter === "all"
                  ? { label: "Clear search", onClick: () => setSearch("") }
                  : { label: "Search every stage", onClick: () => setFilter("all") }
              }
            />
          )}

          {data && !nobodyMatches && DOCTOR_GROUPS.map(renderGroup)}

          {secondConsults.length > 0 && (
            <LabSection
              icon={Repeat}
              tone="second"
              title="Second consult"
              detail="checked in with you in HealthRay · opens in Scribe"
              count={secondConsults.length}
              open={isShown("second")}
              onToggle={term ? null : () => toggleGroup("second")}
            >
              <ul className="pt-list">
                {secondConsults.map((consult) => (
                  <DoctorQueueRow
                    key={consult.appointmentId}
                    href={secondConsultHref(consult)}
                    onOpen={() => leaveConsult(() => navigate(secondConsultHref(consult)))}
                    patient={consult}
                    when={consult.appointmentTime}
                    meta={[
                      consult.visitType,
                      consult.floorDoctor && `floor visit with ${consult.floorDoctor}`,
                    ]}
                    side={
                      <span className="doc-row__state">{consult.seen ? "Seen" : "Checked in"}</span>
                    }
                  />
                ))}
              </ul>
            </LabSection>
          )}

          {!rxMo && (
            <EarlierPrescriptions search={debounced} activeId={activeId} onOpen={openVisit} />
          )}
        </section>

        <ListResizer width={listWidth} limits={LIST_WIDTH} onChange={setListWidth} />

        <section className="station-detail doc-detail" aria-label="Patient details">
          {activeId ? (
            <DoctorConsultPage key={activeId} visitId={activeId} leaveRef={leaveRef} />
          ) : (
            <LabEmpty icon={Stethoscope} title="No patient open">
              Choose a patient from the list to see their consultation here.
            </LabEmpty>
          )}
        </section>
      </div>

      {toast && (
        <div className="toast show" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
