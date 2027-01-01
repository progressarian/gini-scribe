import {
  useNotificationCategories,
  useSetNotificationCategory,
} from "../../queries/hooks/useAppNotifications";
import { toast } from "../../stores/uiStore";
import { AppListError, AppListSkeleton } from "../billing/AppListStates";
import { requestErrorOf } from "../billing/format";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch";
import { whenText } from "./text";
import TableLoading from "../ui/TableLoading";

function CategoryRow({ item }) {
  const save = useSetNotificationCategory();
  const change = async (enabled) => {
    try {
      await save.mutateAsync({ category: item.category, enabled });
      toast(`${item.label} switched ${enabled ? "on" : "off"}`, "success");
    } catch (e) {
      toast(requestErrorOf(e, "Could not change the category"), "error", 7000);
    }
  };
  return (
    <tr>
      <td data-label="Category" className="appn-text">
        <strong>{item.label}</strong>
        <div className="flow-muted">{item.hint}</div>
      </td>
      <td data-label="Last changed">
        {item.updated_at ? (
          <>
            {whenText(item.updated_at)}
            <div className="flow-muted">{item.updated_by_name}</div>
          </>
        ) : (
          "Never"
        )}
      </td>
      <td data-label="Send">
        <ToggleSwitch
          className="app-switch"
          checked={item.enabled}
          disabled={save.isPending}
          label={save.isPending ? "Saving…" : item.enabled ? "On" : "Off"}
          hint={`Send ${item.label}`}
          onChange={change}
        />
      </td>
    </tr>
  );
}

export default function CategoriesCard() {
  const { data = [], isLoading, isFetching, isError, refetch } = useNotificationCategories();
  return (
    <div className="flow-card bill-stack">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Notification categories</h2>
        <InfoTip label="notification categories">
          Switch a category off to stop it for every patient. Nothing is saved in the app and no
          phone alert goes out until you switch it on again. When a category is on, each patient can
          still turn its phone alert off.
        </InfoTip>
      </div>
      {isLoading ? (
        <AppListSkeleton />
      ) : isError ? (
        <AppListError what="the categories" onRetry={refetch} />
      ) : (
        <div className="fset__scroll fset__scroll--wide disc-list">
          <TableLoading loading={isFetching} />
          <table className="flow-table" aria-label="Notification categories">
            <thead>
              <tr>
                <th>Category</th>
                <th>Last changed</th>
                <th>Send</th>
              </tr>
            </thead>
            <tbody>
              {data.map((item) => (
                <CategoryRow key={item.category} item={item} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
