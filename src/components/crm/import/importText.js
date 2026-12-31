import { errorText as reasonOf } from "../../../lib/errorText.js";

const TRY_AGAIN = / Please try again\.$/;

export const errorText = (e, fallback) =>
  e?.response || e?.isAxiosError
    ? `${fallback.replace(TRY_AGAIN, "")} ${reasonOf(e)}`
    : e?.message || fallback;
