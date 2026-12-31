import { errorText } from "../lib/errorText";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Download, SearchX, TriangleAlert, Users } from "lucide-react";
import { usePatientBlockStatus } from "../queries/hooks/usePatientBlocks";
import BlockPatientModal from "../components/patient/BlockPatientModal";
import PhoneFamilyModal from "../components/patient/PhoneFamilyModal";
import FindPatientRow from "../components/patient/FindPatientRow.jsx";
import {
  ActivePatientFilters,
  PatientFilterButton,
  PatientSort,
} from "../components/patient/PatientListFilters.jsx";
import Ico from "../components/giniflow/Ico";
import StationBar from "../components/giniflow/StationBar";
import LoadingRows, { LoadingCount } from "../components/giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../components/giniflow/lab/LabSection";
import Pagination from "../components/ui/Pagination.jsx";
import SearchBox from "../components/ui/SearchBox.jsx";
import { hasAnyCapability, hasCapability, CAPABILITIES } from "../../shared/permissions.js";
import { PAGE_CAPABILITIES } from "../config/routes.js";
import { EMPTY_PATIENT_FILTERS } from "../../shared/patientListFilters.js";
import useAuthStore from "../stores/authStore.js";
import usePatientStore from "../stores/patientStore.js";
import useUiStore, { toast } from "../stores/uiStore.js";
import api from "../services/api.js";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "./FindPage.css";

export default function FindPage() {
  const navigate = useNavigate();
  const scrollRef = useRef(null);
  const { currentDoctor } = useAuthStore();
  const canExportDirectory = hasCapability(currentDoctor?.role, CAPABILITIES.ADMIN);
  const [exporting, setExporting] = useState(false);
  const exportDirectory = async () => {
    setExporting(true);
    try {
      const r = await api.get("/api/patients/directory-export", { responseType: "blob" });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `patients-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast(e?.response?.data?.error || "Could not export the patient list", "error");
    } finally {
      setExporting(false);
    }
  };
  const { loadPatientDB } = usePatientStore();
  const {
    searchQuery,
    searchFilters,
    searchSort,
    searchFailed,
    dbPatients,
    searchLoading,
    searchPage,
    searchPageSize,
    searchTotal,
    debouncedSearch,
    applySearch,
    loadPatientPage,
    setSearchPageSize,
    initFind,
  } = useUiStore();

  const blocks =
    usePatientBlockStatus((dbPatients || []).map((p) => p.id).filter(Boolean)).data || {};
  const canBlock = hasCapability(currentDoctor?.role, CAPABILITIES.ADMIN);
  const canOpenVisit = hasAnyCapability(currentDoctor, PAGE_CAPABILITIES["/visit"]);
  const [blockTarget, setBlockTarget] = useState(null);
  const [familyTarget, setFamilyTarget] = useState(null);

  useEffect(() => {
    initFind();
  }, [initFind]);

  const goToPage = (next) => {
    scrollRef.current?.scrollTo({ top: 0 });
    loadPatientPage(next);
  };

  const clearFilters = () => applySearch({ searchFilters: EMPTY_PATIENT_FILTERS });

  const isFiltered = Object.values(searchFilters).some(Boolean);

  const openPatient = (patient) => {
    loadPatientDB(patient);
    navigate("/visit");
  };

  return (
    <>
      <div className="gf lab-room find">
        <StationBar
          icon={<Ico as={Users} size={16} />}
          title="Find Patient"
          showStations={false}
          tools={
            <>
              <SearchBox
                value={searchQuery}
                onChange={debouncedSearch}
                label="Search patients"
                placeholder="Search by name, phone, or file number..."
                alwaysOpen
                autoFocus
              />
              {canExportDirectory && (
                <button
                  type="button"
                  className="station-bar-btn"
                  onClick={exportDirectory}
                  disabled={exporting}
                >
                  <Ico as={Download} />
                  {exporting ? "Exporting…" : "Export all patients list"}
                </button>
              )}
            </>
          }
        />
        <div className="scroll" ref={scrollRef}>
          <div className="inner">
            <div className="lab-queue">
              <div className="find__toolbar">
                <PatientFilterButton
                  filters={searchFilters}
                  canFilterBlocked={canBlock}
                  onChange={(next) => applySearch({ searchFilters: next })}
                />
                <PatientSort
                  value={searchSort}
                  onChange={(val) => applySearch({ searchSort: val })}
                />
              </div>

              <ActivePatientFilters
                filters={searchFilters}
                onChange={(next) => applySearch({ searchFilters: next })}
                onClearAll={clearFilters}
              />

              <LabSection
                icon={Users}
                title="Patients"
                count={searchLoading ? <LoadingCount /> : searchTotal}
              >
                {searchLoading ? (
                  <LoadingRows page label="Loading patients" rows={8} />
                ) : searchFailed ? (
                  <div role="alert">
                    <LabEmpty
                      icon={TriangleAlert}
                      title="Unable to load patients"
                      action={{ label: "Try again", onClick: () => loadPatientPage(searchPage) }}
                    >
                      {errorText(searchFailed)}
                    </LabEmpty>
                  </div>
                ) : dbPatients.length === 0 ? (
                  <LabEmpty
                    icon={SearchX}
                    title={isFiltered ? "No patients match these filters" : "No patients found"}
                    action={isFiltered ? { label: "Clear filters", onClick: clearFilters } : null}
                  >
                    {!isFiltered && "Try name, phone number, or file number"}
                  </LabEmpty>
                ) : (
                  <ul className="pt-list">
                    {dbPatients.map((patient) => (
                      <FindPatientRow
                        key={patient.id}
                        patient={patient}
                        block={blocks[patient.id]}
                        canBlock={canBlock}
                        onOpen={canOpenVisit ? openPatient : undefined}
                        onBlock={setBlockTarget}
                        onFamily={setFamilyTarget}
                      />
                    ))}
                  </ul>
                )}
              </LabSection>

              <Pagination
                page={searchPage}
                pageSize={searchPageSize}
                total={searchTotal}
                onChange={goToPage}
                onPageSizeChange={setSearchPageSize}
                disabled={searchLoading}
                showGoTo
                unit="patients"
              />
            </div>
          </div>
        </div>
      </div>

      {blockTarget && (
        <BlockPatientModal patient={blockTarget} onClose={() => setBlockTarget(null)} />
      )}

      {familyTarget && (
        <PhoneFamilyModal patient={familyTarget} onClose={() => setFamilyTarget(null)} />
      )}
    </>
  );
}
