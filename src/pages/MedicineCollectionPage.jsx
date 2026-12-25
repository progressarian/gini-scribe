import { useEffect, useId, useRef, useState } from "react";
import { ClipboardCheck, FileBarChart, PackageCheck, PackageX } from "lucide-react";
import StationDateFilter, { StationPastDayBanner } from "../components/giniflow/StationDateFilter";
import LabViewTabs from "../components/giniflow/lab/LabViewTabs";
import CollectionPanel from "../components/medicineCollection/CollectionPanel";
import CollectionReport from "../components/medicineCollection/CollectionReport";
import CollectionWorklist from "../components/medicineCollection/CollectionWorklist";
import RequestsShell from "../components/medicineRequests/RequestsShell";
import ListResizer, { useListWidth } from "../components/ui/ListResizer";
import SearchBox from "../components/ui/SearchBox";
import useDebounced from "../hooks/useDebounced";
import useStationDate from "../hooks/useStationDate";
import { useCollectionWorklist } from "../queries/hooks/useMedicineCollection";
import "./MedicineCollectionPage.css";

const PAGE_SIZE = 25;
const LIST_WIDTH = { key: "medicine-collection-list-width", min: 320, max: 580, initial: 420 };
const VIEWS = [
  { key: "mark", label: "Mark collection", icon: ClipboardCheck },
  { key: "report", label: "Collection report", icon: FileBarChart },
  { key: "missed", label: "Not collected", icon: PackageX },
];

export default function MedicineCollectionPage() {
  const [view, setView] = useState("mark");
  const { date, setDate, today } = useStationDate();
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [patient, setPatient] = useState(null);
  const [listWidth, setListWidth] = useListWidth(LIST_WIDTH);
  const panelId = useId();
  const marking = view === "mark";
  const day = date || today;

  const [shownFor, setShownFor] = useState({ day, term });
  if (shownFor.day !== day || shownFor.term !== term) {
    setPage(1);
    if (shownFor.day !== day) setPatient(null);
    setShownFor({ day, term });
  }

  const split = useRef(null);
  useEffect(() => {
    if (patient) split.current?.lastElementChild.scrollIntoView({ block: "start" });
  }, [patient]);

  const worklist = useCollectionWorklist({ date: day, q: term, page, limit: PAGE_SIZE });

  return (
    <RequestsShell
      icon={PackageCheck}
      title="Medicine collection"
      info="What each patient took from the pharmacy"
      failed={marking && worklist.isError}
      fill={marking}
      onRefresh={marking ? worklist.refetch : null}
      refreshing={worklist.isRefetching}
      banner={
        marking ? (
          <StationPastDayBanner
            date={date}
            onToday={() => setDate("")}
            hint="marks are saved on this day"
          />
        ) : null
      }
      tools={
        marking ? (
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label="Search patients by name or file number"
              placeholder="Patient name or file no…"
              alwaysOpen
            />
            <StationDateFilter
              date={date}
              today={today}
              onDate={setDate}
              inline
              label="Prescription date"
            />
          </>
        ) : null
      }
    >
      <LabViewTabs
        tabs={VIEWS}
        view={view}
        onView={setView}
        label="Medicine collection view"
        panelId={panelId}
      />
      {marking ? (
        <div
          id={panelId}
          ref={split}
          role="tabpanel"
          aria-label="Mark collection"
          className="ar-split lab-split mcol-split"
          style={{ "--lab-entry": `${listWidth}px` }}
        >
          <CollectionWorklist
            query={worklist}
            date={date}
            term={term}
            page={page}
            pageSize={PAGE_SIZE}
            onPage={setPage}
            selectedId={patient?.patient_id}
            onOpen={setPatient}
            onClearSearch={() => setSearch("")}
          />
          <ListResizer width={listWidth} limits={LIST_WIDTH} onChange={setListWidth} />
          <CollectionPanel patient={patient} date={day} />
        </div>
      ) : (
        <div id={panelId} role="tabpanel" aria-label={VIEWS.find(({ key }) => key === view).label}>
          <CollectionReport view={view} />
        </div>
      )}
    </RequestsShell>
  );
}
