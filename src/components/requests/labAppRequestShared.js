import queryClient from "../../queries/client";
import { qk } from "../../queries/keys";
import { APPROVALS_WAITING_KEY } from "../../queries/hooks/useApprovals";
import { HOME_COLLECTION_LOAD_KEY } from "../../queries/hooks/useHomeCollectionLoad";
import { formatWeekdayDate } from "../../../shared/dateFormat.js";

export const longDate = (iso) => (iso ? formatWeekdayDate(String(iso).slice(0, 10)) : "Not chosen");

export const addressOf = (r) =>
  [r.address_house, r.address_street, r.address_landmark, r.address_pincode]
    .filter(Boolean)
    .join(", ");

export const refreshLabAppRequests = () => {
  queryClient.invalidateQueries({ queryKey: qk.labAppRequests.all });
  queryClient.invalidateQueries({ queryKey: ["labRequests"] });
  queryClient.invalidateQueries({ queryKey: HOME_COLLECTION_LOAD_KEY });
  queryClient.invalidateQueries({ queryKey: APPROVALS_WAITING_KEY });
};
