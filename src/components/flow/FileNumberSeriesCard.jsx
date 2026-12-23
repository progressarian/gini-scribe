import { useEffect, useState } from "react";
import { toast } from "../../stores/uiStore";
import InfoTip from "../ui/InfoTip.jsx";
import { codeTyped, digitsTyped, errorOf } from "../billing/format";
import { useFileSeries, useSaveFileSeries } from "../../queries/hooks/useFileSeries";

const FIELDS = [
  { key: "prefix", label: "Prefix", typed: codeTyped, maxLength: 30, placeholder: "None" },
  {
    key: "number_width",
    label: "Minimum digits",
    typed: digitsTyped,
    maxLength: 2,
    numeric: true,
  },
  { key: "next_no", label: "Next number", typed: digitsTyped, maxLength: 12, numeric: true },
];

const formOf = (series) => ({
  prefix: series?.prefix ?? "",
  number_width: series ? String(series.number_width) : "",
  next_no: series ? String(series.next_no) : "",
});

function problemsOf(form) {
  const problems = {};
  const width = Number(form.number_width);
  if (!form.number_width || width < 1 || width > 12) {
    problems.number_width = "Enter a number of digits from 1 to 12.";
  }
  if (!form.next_no || Number(form.next_no) < 1) {
    problems.next_no = "Enter the next number, 1 or more.";
  }
  return problems;
}

export default function FileNumberSeriesCard() {
  const { data, isLoading, isError, refetch } = useFileSeries();
  const save = useSaveFileSeries();
  const series = data?.[0] ?? null;
  const [form, setForm] = useState(formOf(null));
  const [problems, setProblems] = useState({});
  const [failure, setFailure] = useState("");

  useEffect(() => {
    if (series) setForm(formOf(series));
  }, [series]);

  const saved = formOf(series);
  const dirty = !!series && FIELDS.some(({ key }) => form[key] !== saved[key]);
  const busy = isLoading || save.isPending;
  const preview =
    Object.keys(problemsOf(form)).length === 0
      ? `${form.prefix}${form.next_no.padStart(Number(form.number_width), "0")}`
      : "—";

  const change = (field) => (e) => {
    setForm((f) => ({ ...f, [field.key]: field.typed(e.target.value) }));
    setFailure("");
  };

  const submit = async (e) => {
    e.preventDefault();
    const found = problemsOf(form);
    setProblems(found);
    if (Object.keys(found).length) return;
    try {
      await save.mutateAsync(form);
      toast("Patient file number series saved", "success");
    } catch (err) {
      setFailure(errorOf(err, "Could not save the file number series"));
    }
  };

  return (
    <section className="flow-card fset__section" aria-labelledby="fset-file-series-title">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title" id="fset-file-series-title">
          Patient file numbers
        </h2>
        <InfoTip label="patient file numbers">
          Every new patient registered in Gini gets the prefix followed by the next number, and the
          number then moves up by one. Minimum digits adds leading zeros to short numbers. You can
          set the next number to any value, lower ones included. A number that a patient already
          holds is skipped, so two patients never share a file number. Patients who already have a
          number keep it.
        </InfoTip>
      </div>
      {isError ? (
        <p className="fset__hint" role="alert">
          Unable to load the file number series.{" "}
          <button type="button" className="flow-btn" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <form className="fset__limits-form fset__series-form" onSubmit={submit} noValidate>
          <div className="fset__machine-grid fset__limits fset__series-fields">
            {FIELDS.map((field) => {
              const id = `fset-file-series-${field.key}`;
              const error = problems[field.key];
              return (
                <div className="fset__field" key={field.key}>
                  <label htmlFor={id}>{field.label}</label>
                  <input
                    id={id}
                    className="jb-assign"
                    inputMode={field.numeric ? "numeric" : undefined}
                    maxLength={field.maxLength}
                    placeholder={field.placeholder}
                    disabled={busy}
                    value={form[field.key]}
                    aria-invalid={!!error}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={change(field)}
                  />
                  {error && (
                    <small className="fset__error" id={`${id}-error`}>
                      {error}
                    </small>
                  )}
                </div>
              );
            })}
            <div className="fset__preview">
              <span id="fset-file-series-preview">Next patient gets</span>
              <code aria-labelledby="fset-file-series-preview">
                {isLoading ? "Loading…" : preview}
              </code>
            </div>
          </div>
          <div className="fset__limits-actions">
            <button className="flow-btn flow-btn-primary" type="submit" disabled={busy || !dirty}>
              {save.isPending ? "Saving…" : "Save file numbers"}
            </button>
          </div>
          {failure && (
            <p className="fset__error" role="alert">
              {failure}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
