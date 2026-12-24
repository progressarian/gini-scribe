import { Link } from "react-router-dom";
import { money } from "../../dashboard/dashboardText";
import { clock, countState, gapText } from "../../staff/staffText";

function Gap({ difference }) {
  return (
    <span className={`shc-gap shc-gap--${countState(difference)}`}>
      {gapText(difference, money)}
    </span>
  );
}

export default function ShiftHistory({ shifts }) {
  const listed = shifts.filter((shift) => !shift.is_open);
  if (!listed.length) return null;
  return (
    <div className="bc-card">
      <h3 className="bc-card__title">Your earlier shifts</h3>
      <div className="ltablewrap">
        <table className="ltable shc-table" aria-label="Your earlier shifts">
          <thead>
            <tr>
              <th scope="col">Opened</th>
              <th scope="col">Closed</th>
              <th scope="col" className="bc-shift__num">
                Expected cash
              </th>
              <th scope="col" className="bc-shift__num">
                Counted cash
              </th>
              <th scope="col">Cash</th>
              <th scope="col">Card</th>
              <th scope="col">UPI</th>
              <th scope="col">
                <span className="sr-only">Handover slip</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {listed.map((shift) => (
              <tr key={shift.id}>
                <td>{clock(shift.opened_at)}</td>
                <td>{clock(shift.closed_at)}</td>
                <td className="bc-shift__num">{money(shift.expected_cash)}</td>
                <td className="bc-shift__num">
                  {shift.counted_cash === null ? "Not counted" : money(shift.counted_cash)}
                </td>
                <td>
                  <Gap difference={shift.difference} />
                </td>
                <td>
                  <Gap difference={shift.tally.card.difference} />
                </td>
                <td>
                  <Gap difference={shift.tally.upi.difference} />
                </td>
                <td>
                  <Link
                    to={`/billing/shift-slip/${shift.id}`}
                    target="_blank"
                    rel="noopener"
                    aria-label={`Handover slip for the shift closed ${clock(shift.closed_at)}`}
                  >
                    Slip
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
