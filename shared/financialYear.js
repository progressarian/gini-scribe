const DAY_MS = 24 * 60 * 60 * 1000;

const utc = (isoDate) => Date.parse(`${isoDate}T00:00:00Z`);

export function financialYearEnd(isoDate) {
  const [year, month] = String(isoDate).split("-").map(Number);
  return `${month >= 4 ? year + 1 : year}-03-31`;
}

export const daysUntil = (fromIsoDate, toIsoDate) =>
  Math.round((utc(toIsoDate) - utc(fromIsoDate)) / DAY_MS);

export const RATE_ENDING_STAGES = [7, 5, 2, 1, 0];

export function rateEndingStage(daysLeft) {
  if (daysLeft < 0 || daysLeft > RATE_ENDING_STAGES[0]) return null;
  return RATE_ENDING_STAGES.filter((stage) => stage >= daysLeft).at(-1);
}
