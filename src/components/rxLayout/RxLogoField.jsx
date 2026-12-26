import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import api from "../../services/api.js";
import { toast } from "../../stores/uiStore.js";
import InfoTip from "../ui/InfoTip.jsx";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const readAsDataUri = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not read that file"));
    r.readAsDataURL(file);
  });

const PREVIEW_KEY = ["admin", "prescription-preview"];

export default function RxLogoField({
  title,
  hint,
  name,
  background,
  path = `/api/admin/${name}`,
  previewKey = PREVIEW_KEY,
  canRemoveBackground = false,
}) {
  const queryClient = useQueryClient();
  const { data: logo } = useQuery({
    queryKey: ["admin", name],
    queryFn: async () => (await api.get(path)).data,
  });
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin", name] });
    queryClient.invalidateQueries({ queryKey: previewKey });
  };

  const upload = async (file) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) return toast("Pick an image under 4MB", "error");
    setBusy(true);
    try {
      const dataUri = await readAsDataUri(file);
      const saved = (await api.put(path, { dataUri })).data;
      refresh();
      toast(`${title} updated — trimmed and resized to ${saved.width}×${saved.height}`, "success");
      if (saved.warning) toast(saved.warning, "warn");
    } catch (e) {
      toast(e?.response?.data?.error || e.message || "Could not save the logo", "error");
    } finally {
      setBusy(false);
    }
  };

  const removeBackground = async () => {
    setBusy(true);
    try {
      await api.post(`${path}/remove-background`);
      refresh();
      toast(`${title}: background removed`, "success");
    } catch (e) {
      toast(e?.response?.data?.error || "Could not remove the background", "error");
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await api.delete(path);
      refresh();
      toast(`${title} reset`, "success");
    } catch (e) {
      toast(e?.response?.data?.error || "Could not reset the logo", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset className="rxf__group">
      <legend className="rxf__legend">{title}</legend>
      <InfoTip label={`${title.toLowerCase()} artwork`}>
        {hint} Upload artwork with a transparent background that reads on the header colour. The
        file is trimmed and resized, and is saved as soon as you choose it.
      </InfoTip>

      <div className="rxf__logoRow">
        <div className="rxf__logoWell" style={{ background }}>
          {logo?.dataUri ? (
            <img
              src={logo.dataUri}
              alt={`Current ${title.toLowerCase()}`}
              className="rxf__logoImg"
            />
          ) : (
            <span className="rxf__logoNone">No image</span>
          )}
        </div>
        <div className="rxf__logoMeta">
          <div className="rxf__logoState">
            {!logo?.dataUri ? "Not added" : logo.isDefault ? "Built-in image" : "Custom image"}
            {logo?.width ? ` · ${logo.width}×${logo.height}` : ""}
            {logo?.bytes ? ` · ${Math.round(logo.bytes / 1024)} KB` : ""}
          </div>
          <div className="rxf__logoBtns">
            <label className={`rxf__upload${busy ? " rxf__upload--busy" : ""}`}>
              {busy ? "Working…" : "Choose image…"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                disabled={busy}
                onChange={(e) => {
                  upload(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {canRemoveBackground && logo?.warning ? (
              <button
                type="button"
                className="rxf__reset"
                disabled={busy}
                onClick={removeBackground}
              >
                Remove background
              </button>
            ) : null}
            {logo && !logo.isDefault && (
              <button type="button" className="rxf__reset" disabled={busy} onClick={reset}>
                Remove custom image
              </button>
            )}
          </div>
        </div>
      </div>

      {logo?.warning ? (
        <p className="rxf__warn">
          <AlertTriangle size={14} aria-hidden="true" />{" "}
          {canRemoveBackground
            ? "This image has a background, which will print as a box behind the signature. Press Remove background to keep only the ink."
            : logo.warning}
        </p>
      ) : null}
    </fieldset>
  );
}
