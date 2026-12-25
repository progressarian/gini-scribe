export const NO_FILTERS = {
  from: "",
  to: "",
  category: "",
  doctor_id: "",
  payer: "",
  reference: "",
};

const IST_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export const indiaToday = () => IST_DAY.format(new Date());

export const paiseOf = (text) => {
  const value = Number(text);
  return text === "" || !Number.isFinite(value) ? null : Math.round(value * 100);
};

export const rupeeText = (paise) => (paise / 100).toFixed(2);

export const daysText = (days) => (days === 1 ? "1 day" : `${days} days`);

export const billsText = (count) => (count === 1 ? "1 bill" : `${count} bills`);
