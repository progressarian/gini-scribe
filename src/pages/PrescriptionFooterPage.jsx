import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import LoadingRows from "../components/giniflow/LoadingRows.jsx";
import api from "../services/api.js";
import { toast } from "../stores/uiStore.js";
import InfoTip from "../components/ui/InfoTip.jsx";
import {
  useRxParameterDefaults,
  useSaveRxParameterDefaults,
} from "../queries/hooks/useRxParameters";
import RxFooterForm from "../components/rxLayout/RxFooterForm.jsx";
import RxHeaderForm from "../components/rxLayout/RxHeaderForm.jsx";
import RxParameterDefaults from "../components/rxLayout/RxParameterDefaults.jsx";
import RxPreview from "../components/rxLayout/RxPreview.jsx";
import RxSectionOrder from "../components/rxLayout/RxSectionOrder.jsx";
import { normalizeRxFooterOptions, normalizeRxHeader } from "../../shared/rxLetterhead.js";
import { normalizeRxSectionOrder } from "../../shared/rxSections.js";
import "./PrescriptionFooterPage.css";

const LAYOUT_KEY = ["admin", "prescription-footer"];

const useLayout = () =>
  useQuery({
    queryKey: LAYOUT_KEY,
    queryFn: async () => (await api.get("/api/admin/prescription-footer")).data,
  });

const formFrom = (layout) => ({
  serviceLines: (layout.serviceLines || []).map((text, id) => ({ id, text })),
  appLine: layout.appLine || "",
  storeLine: layout.storeLine || "",
  hospital: {
    name: layout.hospital?.name || "",
    address: layout.hospital?.address || "",
    phone: layout.hospital?.phone || "",
  },
  sectionOrder: normalizeRxSectionOrder(layout.sectionOrder),
  header: normalizeRxHeader(layout.header),
  footer: normalizeRxFooterOptions(layout.footer),
});

const payloadFrom = (form, saved) => ({
  serviceLines: form.serviceLines.map(({ text }) => text.trim()).filter(Boolean),
  appLine: form.appLine.trim(),
  storeLine: form.storeLine.trim(),
  hospital: Object.fromEntries(
    Object.entries(form.hospital).map(([key, value]) => [
      key,
      value.trim() || saved.hospital?.[key] || "",
    ]),
  ),
  sectionOrder: form.sectionOrder,
  header: normalizeRxHeader(form.header),
  footer: normalizeRxFooterOptions(form.footer),
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function LayoutEditor({ layout }) {
  const queryClient = useQueryClient();
  const parameterQuery = useRxParameterDefaults();
  const saveParameters = useSaveRxParameterDefaults();
  const [form, setForm] = useState(() => formFrom(layout));
  const [parameterEdits, setParameterEdits] = useState(null);

  const savedParameters = parameterQuery.data?.parameters;
  const parameters = parameterEdits || savedParameters || [];
  const payload = payloadFrom(form, layout);
  const layoutDirty = !same(payload, payloadFrom(formFrom(layout), layout));
  const parametersDirty = !!parameterEdits && !same(parameterEdits, savedParameters);
  const dirty = layoutDirty || parametersDirty;

  const save = useMutation({
    mutationFn: async () => {
      if (layoutDirty) {
        const saved = (await api.put("/api/admin/prescription-footer", payload)).data;
        queryClient.setQueryData(LAYOUT_KEY, saved);
        setForm(formFrom(saved));
      }
      if (parametersDirty) {
        await saveParameters.mutateAsync(parameterEdits);
        setParameterEdits(null);
      }
    },
    onSuccess: () => toast("Saved — prescriptions now use this layout", "success"),
    onError: (e) => toast(e?.response?.data?.error || "Could not save the layout", "error"),
  });

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (patch) => setForm((f) => ({ ...f, ...patch }));
  const changePart = (part) => (patch) =>
    setForm((f) => ({ ...f, [part]: { ...f[part], ...patch } }));

  const discard = () => {
    setForm(formFrom(layout));
    setParameterEdits(null);
  };

  const preview = {
    ...payload,
    ...(parameters.length && {
      parameters: parameters.map(({ key, label, unit }) => ({ key, label, unit: unit || "" })),
    }),
  };

  return (
    <div className="rxf">
      <form
        className="rxf__main"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && !save.isPending) save.mutate();
        }}
      >
        <section className="rxf__part" aria-labelledby="rxf-header">
          <h2 className="rxf__partTitle" id="rxf-header">
            Header
          </h2>
          <RxHeaderForm
            hospital={form.hospital}
            savedHospital={layout.hospital}
            header={form.header}
            onHospital={changePart("hospital")}
            onHeader={changePart("header")}
          />
        </section>

        <section className="rxf__part" aria-labelledby="rxf-body">
          <h2 className="rxf__partTitle" id="rxf-body">
            Body
          </h2>
          <RxSectionOrder
            order={form.sectionOrder}
            onChange={(sectionOrder) => change({ sectionOrder })}
          />
          <RxParameterDefaults
            query={parameterQuery}
            parameters={parameters}
            onChange={setParameterEdits}
          />
        </section>

        <section className="rxf__part" aria-labelledby="rxf-footer">
          <h2 className="rxf__partTitle" id="rxf-footer">
            Footer
          </h2>
          <RxFooterForm
            hospital={form.hospital}
            savedHospital={layout.hospital}
            serviceLines={form.serviceLines}
            appLine={form.appLine}
            storeLine={form.storeLine}
            header={form.header}
            footer={form.footer}
            onChange={change}
            onFooter={changePart("footer")}
            onHospital={changePart("hospital")}
            onHeader={changePart("header")}
          />
        </section>

        <div className="rxf__actions">
          <button className="rxf__save" type="submit" disabled={!dirty || save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="rxf__reset"
            disabled={!dirty || save.isPending}
            onClick={discard}
          >
            Discard changes
          </button>
          <span className="rxf__note" aria-live="polite">
            {dirty ? "You have unsaved changes." : "All changes saved."}
          </span>
          <InfoTip label="where this layout is used">
            This layout is used for printing here and in the patient app. HealthRay prescriptions
            and copies issued before layout updates were supported keep their original look.
          </InfoTip>
        </div>
      </form>
      <RxPreview layout={preview} />
    </div>
  );
}

export default function PrescriptionFooterPage() {
  const { data, isLoading, isError, refetch } = useLayout();
  if (isLoading)
    return <LoadingRows label="Loading the prescription layout…" type="lines" rows={6} />;
  if (isError && !data)
    return (
      <p className="rxf__hint" role="alert">
        Couldn&apos;t load the prescription layout.{" "}
        <button type="button" className="rxf__add" onClick={() => refetch()}>
          Try again
        </button>
      </p>
    );
  return <LayoutEditor layout={data} />;
}
