import { useEffect, useId, useState } from "react";
import { CircleSlash, IdCard, Plus, SearchX, UserCheck, Users } from "lucide-react";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions";
import { MEMBERSHIP_CARD_STATUSES, MEMBERSHIP_SORTS } from "../../../shared/billingVocab";
import { useMembershipRegister } from "../../queries/hooks/useBilling";
import useAuthStore from "../../stores/authStore";
import MembershipCardAdd from "../../components/billing/counter/MembershipCardAdd";
import { CardDetail } from "../../components/billing/counter/MembershipsPanel";
import MembershipFilters from "../../components/billing/memberships/MembershipFilters";
import MembershipTable from "../../components/billing/memberships/MembershipTable";
import MembershipTiles from "../../components/billing/memberships/MembershipTiles";
import ListPager from "../../components/billing/reportView/ListPager";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LabViewTabs from "../../components/giniflow/lab/LabViewTabs";
import SearchBox from "../../components/ui/SearchBox";
import TableLoading from "../../components/ui/TableLoading";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./billingCounter.css";
import "../../components/billing/reportView/reports.css";
import "../../components/billing/reportView/listTable.css";
import "../../components/billing/memberships/memberships.css";

const NO_FILTERS = { q: "", status: "", appointments: "", sort: MEMBERSHIP_SORTS[0].key };
const CURRENT = "current";
const SEARCH_MAX = 60;
const STATUS_ICONS = { active: UserCheck, exhausted: IdCard, cancelled: CircleSlash };
const STATUS_TABS = [
  { key: CURRENT, label: "Active and used up", icon: Users },
  ...MEMBERSHIP_CARD_STATUSES.map((status) => ({ ...status, icon: STATUS_ICONS[status.key] })),
];

function MembershipShell({ sub, tools, children }) {
  return (
    <div className="gf lab-room brpt blist mreg">
      <StationBar
        icon={<Ico as={IdCard} size={16} />}
        title="Memberships"
        sub={sub}
        showStations={false}
        tools={tools}
      />
      <div className="scroll">
        <div className="inner">{children}</div>
      </div>
    </div>
  );
}

export default function MembershipRegisterPage() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [openCard, setOpenCard] = useState(null);
  const [adding, setAdding] = useState(false);
  const panelId = useId();
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canEdit = hasCapability(role, CAPABILITIES.BILLING_MEMBERSHIP_EDIT);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.q.trim()), 250);
    return () => clearTimeout(timer);
  }, [filters.q]);

  const register = useMembershipRegister({ ...filters, q: search, page });
  const data = register.data;
  const status = filters.status || CURRENT;
  const filtered = Boolean(filters.q || filters.status || filters.appointments);

  const changeFilters = (next) => {
    setFilters(next);
    setPage(1);
  };

  if (adding) {
    return (
      <MembershipShell sub="Add a membership">
        <div className="lab-queue">
          <MembershipCardAdd
            onDone={(card) => {
              setAdding(false);
              setOpenCard({ id: card.id, edit: false });
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      </MembershipShell>
    );
  }

  if (openCard) {
    return (
      <MembershipShell sub="Card details">
        <div className="lab-queue">
          <CardDetail
            key={`${openCard.id}:${openCard.edit}`}
            cardId={openCard.id}
            startEditing={openCard.edit}
            onBack={() => setOpenCard(null)}
          />
        </div>
      </MembershipShell>
    );
  }

  return (
    <MembershipShell
      sub="Members, visits left and next appointments"
      tools={
        <>
          <SearchBox
            value={filters.q}
            onChange={(q) => changeFilters({ ...filters, q: q.slice(0, SEARCH_MAX) })}
            placeholder="Search name, UHID, phone or card no"
            alwaysOpen
          />
          {canEdit ? (
            <button
              type="button"
              className="station-bar-btn station-bar-btn--primary"
              onClick={() => setAdding(true)}
            >
              <Ico as={Plus} />
              Add membership
            </button>
          ) : null}
        </>
      }
    >
      <div className="mreg-toolbar">
        <LabViewTabs
          tabs={STATUS_TABS}
          view={status}
          onView={(key) => changeFilters({ ...filters, status: key === CURRENT ? "" : key })}
          label="Card status"
          panelId={panelId}
        />
        <MembershipFilters filters={filters} onChange={changeFilters} />
      </div>
      <div
        id={panelId}
        role="tabpanel"
        aria-label={STATUS_TABS.find((tab) => tab.key === status).label}
        aria-busy={register.isFetching}
        className={`lab-queue${register.isPlaceholderData ? " is-stale" : ""}`}
      >
        {register.isError ? (
          <LoadFailed
            title="Unable to load the memberships"
            error={register.error}
            onRetry={register.refetch}
          />
        ) : !data ? (
          <div className="lab-stage">
            <LoadingRows label="Loading memberships" type="table" rows={8} />
          </div>
        ) : (
          <>
            <MembershipTiles totals={data.totals} />
            <LabSection icon={IdCard} tone="received" title="Members" count={data.totals.cards}>
              {data.rows.length ? (
                <>
                  <div
                    className="brpt-scroll"
                    role="region"
                    aria-label="Membership list"
                    tabIndex={0}
                  >
                    <TableLoading loading={register.isFetching} />
                    <MembershipTable
                      rows={data.rows}
                      onOpen={(id) => setOpenCard({ id, edit: false })}
                      onEdit={canEdit ? (id) => setOpenCard({ id, edit: true }) : null}
                    />
                  </div>
                  <ListPager
                    data={data}
                    total={data.totals.cards}
                    unit="cards"
                    label="Membership pages"
                    onPage={setPage}
                  />
                </>
              ) : filtered ? (
                <LabEmpty
                  icon={SearchX}
                  title="No memberships found"
                  action={{ label: "Clear filters", onClick: () => changeFilters(NO_FILTERS) }}
                >
                  No membership matches this search and these filters.
                </LabEmpty>
              ) : (
                <LabEmpty icon={IdCard} title="No memberships yet">
                  Cards appear here once a membership is sold on a bill or added by hand.
                </LabEmpty>
              )}
            </LabSection>
          </>
        )}
      </div>
    </MembershipShell>
  );
}
