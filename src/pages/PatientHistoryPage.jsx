import { errorText } from "../lib/errorText";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { FileClock, Search, SearchX, TriangleAlert, Users } from "lucide-react";
import Ico from "../components/giniflow/Ico";
import StationBar from "../components/giniflow/StationBar";
import LoadingRows from "../components/giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../components/giniflow/lab/LabSection";
import { PatientRow } from "../components/giniflow/lab/LabCards";
import ArrivalPanelHead from "../components/giniflow/reception/ArrivalPanelHead";
import PatientRecords from "../components/patientRecords/PatientRecords";
import SearchBox from "../components/ui/SearchBox";
import useDebounced from "../hooks/useDebounced";
import {
  HISTORY_SEARCH_MIN,
  usePatientHistory,
  usePatientHistorySearch,
} from "../queries/hooks/usePatientHistory";
import { fmtDate } from "../utils/helpers";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "./PatientHistoryPage.css";

const PAGE_PATH = "/patient-history";

const asRow = (patient) => ({
  patientId: patient.id,
  name: patient.name,
  fileNo: patient.file_no,
  refNo: patient.ref_no,
  phone: patient.phone,
  age: patient.age,
  sex: patient.sex,
});

function SearchFailed({ title, error, onRetry }) {
  return (
    <LabEmpty
      icon={TriangleAlert}
      title={title}
      action={{ label: "Try again", onClick: () => onRetry() }}
    >
      {errorText(error)}
    </LabEmpty>
  );
}

function SearchResults({ term, onOpen }) {
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = usePatientHistorySearch(term);
  if (term.length < HISTORY_SEARCH_MIN)
    return (
      <LabEmpty icon={Search} title="Search for a patient">
        Type at least {HISTORY_SEARCH_MIN} letters or numbers: name, file no, ref no, phone, ABHA id
        or bill number.
      </LabEmpty>
    );
  if (isLoading) return <LoadingRows label="Searching patients" rows={4} />;
  if (isError && !data)
    return <SearchFailed title="Unable to search patients" error={error} onRetry={refetch} />;
  const patients = data.pages.flatMap((page) => page.patients);
  if (!patients.length)
    return (
      <LabEmpty icon={SearchX} title={`No patient matches “${term}”`}>
        Check the spelling, or search by file no or phone instead.
      </LabEmpty>
    );
  return (
    <LabSection
      icon={Users}
      tone="all"
      title="Patients"
      count={`${patients.length}${hasNextPage ? "+" : ""}`}
    >
      <ul className="pt-list">
        {patients.map((patient) => (
          <PatientRow
            key={patient.id}
            row={asRow(patient)}
            meta={[
              patient.ref_no && patient.ref_no !== patient.file_no && `Ref ${patient.ref_no}`,
              patient.phone,
            ]}
            opensDialog={false}
            onOpen={onOpen}
            side={patient.last_visit ? `Last visit ${fmtDate(patient.last_visit)}` : null}
          />
        ))}
      </ul>
      {hasNextPage && (
        <div className="pt-history__more">
          {isError && <p role="alert">Unable to load more patients. Please try again.</p>}
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={isFetchingNextPage}
            onClick={() => fetchNextPage()}
          >
            {isFetchingNextPage ? "Loading…" : "Load more"}
          </button>
        </div>
      )}
    </LabSection>
  );
}

function OnePatient({ patientId, onBack }) {
  const { data, isLoading, isError, error, refetch } = usePatientHistory(patientId);
  if (isLoading) return <LoadingRows label="Loading patient" rows={3} />;
  if (isError && [400, 404].includes(error?.response?.status))
    return (
      <LabEmpty
        icon={SearchX}
        title="That patient could not be found"
        action={{ label: "Back to search", onClick: onBack }}
      />
    );
  if (isError && !data)
    return <SearchFailed title="Unable to load this patient" error={error} onRetry={refetch} />;
  return (
    <PatientRecords
      key={patientId}
      patientId={data.patient.id}
      head={<ArrivalPanelHead arrival={asRow(data.patient)} onClose={onBack} />}
    />
  );
}

export default function PatientHistoryPage() {
  const navigate = useNavigate();
  const { patientId } = useParams();
  const { state } = useLocation();
  const [search, setSearch] = useState(state?.search || "");
  const term = useDebounced(search.trim(), 300);

  const onSearch = (value) => {
    setSearch(value);
    if (patientId) navigate(PAGE_PATH);
  };

  return (
    <div className="gf lab-room pt-history">
      <StationBar
        icon={<Ico as={FileClock} size={16} />}
        title="Patient history"
        sub="Old bills, prescriptions and reports"
        tools={
          <SearchBox
            value={search}
            onChange={onSearch}
            label="Search patients"
            placeholder="Name, file no, ref no, phone or bill number"
            alwaysOpen
            autoFocus
          />
        }
      />
      <div className="scroll">
        <div className="inner">
          {patientId ? (
            <OnePatient patientId={patientId} onBack={() => navigate(PAGE_PATH)} />
          ) : (
            <div className="lab-queue">
              <SearchResults
                term={term}
                onOpen={(row) => navigate(`${PAGE_PATH}/${row.patientId}`)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
