import useUrlState, { asNumber, useUrlSearch } from "../../../hooks/useUrlState";

export default function useRxTakenList(period) {
  const [result, setResult] = useUrlState("result", "all");
  const [patientType, setPatientType] = useUrlState("patient_type", "");
  const [page, setPage] = useUrlState("page", 1, asNumber);
  const [pageSize, setPageSize] = useUrlState("size", 25, asNumber);
  const { search, setSearch, q, clear } = useUrlSearch("q", () => setPage(1));

  const fromFirstPage = (setter) => (value) => {
    setter(value);
    setPage(1);
  };

  return {
    filters: {
      ...period,
      ...(result !== "all" ? { result } : {}),
      ...(patientType ? { patient_type: patientType } : {}),
      ...(q ? { q } : {}),
    },
    result,
    setResult: fromFirstPage(setResult),
    patientType,
    setPatientType: fromFirstPage(setPatientType),
    page,
    setPage,
    pageSize,
    setPageSize: fromFirstPage(setPageSize),
    search,
    setSearch,
    clearFilters: () => {
      setResult("all");
      setPatientType("");
      clear();
      setPage(1);
    },
  };
}
