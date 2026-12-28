import { rupees } from "../billing/format";
import { longDate } from "./labAppRequestShared";
import "./LabRequestBill.css";

export default function LabRequestBill({ req, tag, quoted = false, children }) {
  const items = req.items?.length
    ? req.items
    : (req.test_names || []).map((t) => ({ test_name: t, price_known: false }));
  const unpriced = items.filter((i) => !i.price_known).length;
  const nonePriced = unpriced === items.length;
  return (
    <section className="lrb" aria-label="Tests and pricing">
      <header className="lrb__head">
        <span className="lrb__title">
          Tests &amp; pricing <span className="lrb__count">{items.length}</span>
        </span>
        <span className={`lrb__tag ${quoted ? "lrb__tag--quoted" : ""}`}>{tag}</span>
      </header>
      {req.appointment_date ? (
        <p className="lrb__visit">For visit on {longDate(req.appointment_date)}</p>
      ) : null}
      <table className="lrb__table">
        <thead>
          <tr>
            <th scope="col">Test</th>
            <th scope="col" className="lrb__num">
              Approx. price
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) => (
            <tr key={`${item.test_name}-${i}`}>
              <td>
                {item.test_name}
                {item.ordered_by_doctor ? <span className="lrb__dr">Dr ordered</span> : null}
                {item.package_name ? (
                  <span className="lrb__package">Package: {item.package_name}</span>
                ) : null}
              </td>
              <td className={`lrb__num ${item.price_known ? "" : "lrb__muted"}`}>
                {item.price_known ? rupees(item.price) : "Price at desk"}
              </td>
            </tr>
          ))}
        </tbody>
        {req.est_total != null && (
          <tfoot>
            {req.discount_amount > 0 ? (
              <>
                <tr>
                  <td>Subtotal</td>
                  <td className="lrb__num">{rupees(req.subtotal)}</td>
                </tr>
                <tr className="lrb__offer">
                  <td>Offer{req.offer_title ? ` · ${req.offer_title}` : ""}</td>
                  <td className="lrb__num">−{rupees(req.discount_amount)}</td>
                </tr>
              </>
            ) : null}
            <tr className="lrb__total">
              <td>
                Approx. total
                {unpriced && !nonePriced ? (
                  <span className="lrb__note"> + {unpriced} priced at desk</span>
                ) : null}
              </td>
              <td className="lrb__num">{nonePriced ? "Price at desk" : rupees(req.est_total)}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {children}
    </section>
  );
}
