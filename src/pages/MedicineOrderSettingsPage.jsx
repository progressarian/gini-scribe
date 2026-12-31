import { errorText } from "../lib/errorText";
import { useEffect, useId, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Layers,
  ListOrdered,
  Pill,
  Pin,
  RotateCcw,
  Save,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import api from "../services/api.js";
import { toast } from "../stores/uiStore.js";
import ConfirmModal from "../components/ui/ConfirmModal.jsx";
import InfoTip from "../components/ui/InfoTip.jsx";
import SearchBox from "../components/ui/SearchBox.jsx";
import Ico from "../components/giniflow/Ico.jsx";
import LoadingRows from "../components/giniflow/LoadingRows.jsx";
import StationBar from "../components/giniflow/StationBar.jsx";
import { LabEmpty } from "../components/giniflow/lab/LabSection.jsx";
import CategoriesSection from "../components/medicineOrder/CategoriesSection.jsx";
import ClassesSection from "../components/medicineOrder/ClassesSection.jsx";
import PinsSection from "../components/medicineOrder/PinsSection.jsx";
import { toDraft, toPayload, validate } from "../components/medicineOrder/orderDraft.js";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "./PrescriptionFooterPage.css";
import "./MedicineOrderSettingsPage.css";

const QUERY_KEY = ["settings", "rx-order"];

const TABS = [
  { key: "categories", label: "Categories", icon: ListOrdered, search: "Search categories" },
  { key: "classes", label: "Drug classes", icon: Layers, search: "Search drug classes" },
  { key: "pins", label: "Pinned medicines", icon: Pin },
];

const useRxOrder = () =>
  useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await api.get("/api/settings/rx-order")).data,
  });

const useOpenRows = () => {
  const [keys, setKeys] = useState(() => new Set());
  return {
    isOpen: (key) => keys.has(key),
    open: (key) => setKeys((prev) => (prev.has(key) ? prev : new Set(prev).add(key))),
    toggle: (key) =>
      setKeys((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
  };
};

export default function MedicineOrderSettingsPage() {
  const queryClient = useQueryClient();
  const { data, isError, error, refetch } = useRxOrder();
  const [draft, setDraft] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [search, setSearch] = useState("");
  const editor = useOpenRows();

  useEffect(() => {
    if (data?.rules) setDraft(toDraft(data.rules));
  }, [data]);

  const onSaved = (message) => (next) => {
    queryClient.setQueryData(QUERY_KEY, next);
    toast(message, "success");
  };
  const onFailed = (e) =>
    toast(e?.response?.data?.error || "Could not save the medicine order. Try again.", "error");

  const save = useMutation({
    mutationFn: async (body) => (await api.put("/api/settings/rx-order", body)).data,
    onSuccess: onSaved("Medicine order saved. New prescriptions follow it."),
    onError: onFailed,
  });
  const reset = useMutation({
    mutationFn: async () => (await api.delete("/api/settings/rx-order")).data,
    onSuccess: (next) => {
      setConfirmReset(false);
      onSaved("Built-in medicine order restored.")(next);
    },
    onError: onFailed,
  });

  const [params, setParams] = useSearchParams();
  const tabsId = useId();
  const tab = TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "categories";
  const { search: searchLabel } = TABS.find((t) => t.key === tab);
  const openTab = (key) => {
    setSearch("");
    setParams({ tab: key }, { replace: true });
  };
  const onTabKey = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = TABS[(TABS.findIndex((t) => t.key === tab) + step + TABS.length) % TABS.length];
    openTab(next.key);
    document.getElementById(`${tabsId}-${next.key}`)?.focus();
  };
  const errors = useMemo(() => (draft ? validate(draft) : {}), [draft]);
  const errorCount = useMemo(() => {
    if (!draft) return {};
    const count = (list) => list.filter((x) => errors[x.key]).length;
    return {
      categories: count(draft.categories),
      classes: count(draft.classes),
      pins: count(draft.pins),
    };
  }, [draft, errors]);
  const payload = draft ? toPayload(draft) : null;
  const dirty =
    !!data &&
    !!payload &&
    JSON.stringify(payload) !== JSON.stringify(toPayload(toDraft(data.rules)));
  const hasErrors = Object.keys(errors).length > 0;

  const saving = save.isPending;
  const section = {
    draft,
    setDraft,
    errors,
    editor,
    term: search.trim().toLowerCase(),
    onClear: () => setSearch(""),
  };

  return (
    <div className="gf lab-room mord">
      <StationBar
        icon={<Ico as={Pill} size={16} />}
        title="Medicine order"
        sub="The order medicines are listed in on a prescription"
        showStations={false}
        tools={
          draft && (
            <>
              {searchLabel && (
                <SearchBox
                  value={search}
                  onChange={setSearch}
                  label={searchLabel}
                  placeholder="Name or keyword…"
                  alwaysOpen
                />
              )}
              <button
                type="button"
                className="station-bar-btn"
                disabled={reset.isPending || saving}
                onClick={() => setConfirmReset(true)}
              >
                <Ico as={RotateCcw} /> Restore built-in order
              </button>
              {dirty && (
                <button
                  type="button"
                  className="station-bar-btn"
                  disabled={saving}
                  onClick={() => setDraft(toDraft(data.rules))}
                >
                  <Ico as={Undo2} /> Discard changes
                </button>
              )}
              <button
                type="button"
                className="station-bar-btn station-bar-btn--primary"
                disabled={!dirty || hasErrors || saving}
                onClick={() => save.mutate(payload)}
              >
                <Ico as={Save} /> {saving ? "Saving…" : "Save order"}
              </button>
            </>
          )
        }
      />
      <div className="scroll">
        <div className="inner">
          {!draft && !isError && (
            <div className="lab-stage">
              <LoadingRows page label="Loading the medicine order" rows={6} />
            </div>
          )}
          {!draft && isError && (
            <div className="lab-queue" role="alert">
              <LabEmpty
                icon={TriangleAlert}
                title="Unable to load the medicine order"
                action={{ label: "Try again", onClick: () => refetch() }}
              >
                {errorText(error)}
              </LabEmpty>
            </div>
          )}
          {draft && (
            <>
              <div className="lab-tabs-row">
                <div
                  className="st-tabs lab-tabs"
                  role="tablist"
                  aria-label="Medicine order sections"
                >
                  {TABS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      id={`${tabsId}-${t.key}`}
                      aria-selected={t.key === tab}
                      aria-controls={`${tabsId}-panel`}
                      tabIndex={t.key === tab ? 0 : -1}
                      className={`st-tab${t.key === tab ? " on" : ""}`}
                      onClick={() => openTab(t.key)}
                      onKeyDown={onTabKey}
                    >
                      <Ico as={t.icon} size={15} />
                      {t.label}
                      <span className="st-tab-n">{draft[t.key].length}</span>
                      {errorCount[t.key] > 0 && (
                        <span className="st-tab-n arv-tab-crit">{errorCount[t.key]} to fix</span>
                      )}
                    </button>
                  ))}
                </div>
                <InfoTip label="how this order is used">
                  Sets the order medicines are listed in on the consultant and MO prescription
                  screens. Doctors can still move a medicine by hand for one patient. Changes apply
                  to prescriptions started after you save. To re-sort a draft that is already open,
                  use “Standard order” on that prescription.
                </InfoTip>
              </div>
              {hasErrors && (
                <p className="mord__error mord__alert" role="status">
                  <Ico as={TriangleAlert} /> Fix the highlighted fields to save.
                </p>
              )}
              <div
                className="lab-queue"
                id={`${tabsId}-panel`}
                role="tabpanel"
                aria-labelledby={`${tabsId}-${tab}`}
              >
                {tab === "categories" && <CategoriesSection {...section} />}
                {tab === "classes" && <ClassesSection {...section} />}
                {tab === "pins" && (
                  <PinsSection draft={draft} setDraft={setDraft} errors={errors} />
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <ConfirmModal
        open={confirmReset}
        title="Restore the built-in medicine order?"
        message="Every category, drug class and pinned medicine you set here is replaced by the built-in clinical order: Diabetes first, Supplements last. Prescriptions already started keep their current order."
        confirmLabel={reset.isPending ? "Restoring…" : "Restore built-in order"}
        busy={reset.isPending}
        onConfirm={() => reset.mutate()}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
}
