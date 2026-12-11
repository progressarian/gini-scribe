import { useEffect, useRef, useState } from "react";
import { ROUTING } from "./sampleRequests.js";

export default function CreateRequestDialog({ onCreate, onClose }) {
  const ref = useRef(null);
  const [form, setForm] = useState({ patient: "", phone: "", kind: "Therapy", service: "" });
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const submit = (e) => {
    e.preventDefault();
    onCreate(form);
  };

  return (
    <dialog ref={ref} className="preq-dialog" aria-label="Create request" onClose={onClose}>
      <form onSubmit={submit} className="preq-form">
        <h2>Create request</h2>
        <label htmlFor="preq-c-patient">Patient name</label>
        <input id="preq-c-patient" required value={form.patient} onChange={set("patient")} />
        <label htmlFor="preq-c-phone">Mobile</label>
        <input
          id="preq-c-phone"
          required
          inputMode="tel"
          value={form.phone}
          onChange={set("phone")}
        />
        <label htmlFor="preq-c-kind">Type</label>
        <select id="preq-c-kind" value={form.kind} onChange={set("kind")}>
          {Object.keys(ROUTING).map((kind) => (
            <option key={kind}>{kind}</option>
          ))}
        </select>
        <p>Goes to: {ROUTING[form.kind]}</p>
        <label htmlFor="preq-c-service">Service</label>
        <input id="preq-c-service" required value={form.service} onChange={set("service")} />
        <div className="preq-buttons">
          <button type="button" className="preq-btn" onClick={() => ref.current.close()}>
            Cancel
          </button>
          <button type="submit" className="preq-btn preq-btn--primary">
            Create
          </button>
        </div>
      </form>
    </dialog>
  );
}
