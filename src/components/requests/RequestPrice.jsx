import { rupees } from "../billing/format";

// What the app showed the patient when they sent the request. It is read from
// the request itself, never worked out again, so it stays the same when prices
// or offers change later.
export function ServicePrice({ request }) {
  if (request.quoted_price != null)
    return (
      <>
        <strong className="dcr-price">{rupees(request.quoted_price)}</strong>
        {request.plan === "package" && <small className="dcr-sub">for the package</small>}
      </>
    );
  return (
    <span className="dcr-noprice">{request.option_name ? "Price on request" : "Not quoted"}</span>
  );
}

const unpricedOf = (items) => items.filter((i) => !i.price_known).length;

export function LabPrice({ request, showTests = false }) {
  const items = Array.isArray(request.items) ? request.items : [];
  const total = request.est_total;
  const discount = request.discount_amount || 0;
  const unpriced = unpricedOf(items);
  if (total == null) return <span className="dcr-noprice">Not quoted</span>;
  if (items.length > 0 && unpriced === items.length)
    return <span className="dcr-noprice">Price on request</span>;
  return (
    <>
      <strong className="dcr-price">{rupees(total)}</strong>
      {discount > 0 && (
        <>
          {" "}
          <s className="dcr-was">
            <span className="docmgmt-visually-hidden">Before discount </span>
            {rupees(request.subtotal)}
          </s>
          <small className="dcr-sub dcr-sub--offer">
            {rupees(discount)} off{request.offer_title ? ` · ${request.offer_title}` : ""}
          </small>
        </>
      )}
      {unpriced > 0 && (
        <small className="dcr-sub">
          {unpriced} {unpriced === 1 ? "test" : "tests"} not priced
        </small>
      )}
      {showTests && items.length > 1 && (
        <details className="dcr-tests">
          <summary>Price of each test</summary>
          <LabPriceLines items={items} />
        </details>
      )}
    </>
  );
}

export function LabPriceLines({ items }) {
  return (
    <ul className="dcr-lines">
      {items.map((item, i) => (
        <li key={`${item.test_name}-${i}`}>
          <span>
            {item.test_name}
            {item.package_name ? ` (${item.package_name})` : ""}
          </span>
          <span>{item.price_known ? rupees(item.price) : "On request"}</span>
        </li>
      ))}
    </ul>
  );
}
