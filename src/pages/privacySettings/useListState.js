import { useState } from "react";
import { DEFAULT_PAGE_SIZES } from "../../components/ui/Pagination";

export default function useListState(blank) {
  const [filters, setFilters] = useState(blank);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZES[1]);
  const changeFilters = (next) => {
    setFilters(next);
    setPage(1);
  };
  return {
    filters,
    setFilter: (key, value) => changeFilters({ ...filters, [key]: value }),
    setFilters: (patch) => changeFilters({ ...filters, ...patch }),
    clear: () => changeFilters(blank),
    filtered: Object.keys(blank).some((key) => filters[key] !== blank[key]),
    page,
    setPage,
    pageSize,
    setPageSize,
  };
}
