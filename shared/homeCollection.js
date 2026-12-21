export const HOME_SITE_LABEL = { home: "🏠 Home", ghm: "🏥 GHM" };

export const istClock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      })
    : "";

const isoDay = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const dayBefore = (iso) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
};

export const collectionDateOf = ({ home_collection_date, plan_date }) => {
  const chosen = isoDay(home_collection_date);
  if (chosen) return chosen;
  const plan = isoDay(plan_date);
  return plan ? dayBefore(plan) : null;
};

export const homeSampleText = (sample) =>
  sample?.site
    ? [HOME_SITE_LABEL[sample.site] || sample.site, sample.by, istClock(sample.at)]
        .filter(Boolean)
        .join(" · ")
    : "🏠 Home collection";
