import pool from "../../config/db.js";
import { catalogBasePriceSql } from "../pricing.js";
import { CATALOG_NAMES_SQL } from "./labCatalog.js";

export const CATEGORIES = ["lab", "machine"];
export const MOVED_TO_BILLING = "moved_to_billing";

export async function addCatalogTest(
  name,
  { gloss = null, addedBy = null, category = "lab" } = {},
  db = pool,
) {
  const clean = String(name || "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length < 2) {
    throw Object.assign(new Error("A test needs a name"), { status: 400 });
  }

  const { rows: existing } = await db.query(
    `SELECT c.id, c.test_name, ${catalogBasePriceSql("c")} AS price, c.gloss, c.is_active, c.category,
            c.source
       FROM ${CATALOG_NAMES_SQL} n
       JOIN giniflow_test_catalog c ON c.id = n.test_id
      WHERE UPPER(n.name) = UPPER($1)
      ORDER BY n.former
      LIMIT 1`,
    [clean],
  );
  if (existing.length) {
    if (!existing[0].is_active && existing[0].source === MOVED_TO_BILLING) {
      throw Object.assign(
        new Error(
          `${existing[0].test_name} is a billing charge now, not a lab test. An admin can change it back in Settings → Services.`,
        ),
        { status: 409 },
      );
    }
    if (!existing[0].is_active) {
      await db.query(
        `UPDATE giniflow_test_catalog SET is_active = true, updated_at = NOW() WHERE id = $1`,
        [existing[0].id],
      );
    }
    return {
      name: existing[0].test_name,
      price: Number(existing[0].price),
      gloss: existing[0].gloss,
      category: existing[0].category,
      created: false,
    };
  }

  const { rows } = await db.query(
    `INSERT INTO giniflow_test_catalog (test_name, price, gloss, source, category)
     VALUES ($1, 0, $2, $3, $4)
     ON CONFLICT (test_name) DO UPDATE SET is_active = true, updated_at = NOW()
     RETURNING test_name, price, gloss, category`,
    [
      clean,
      gloss,
      addedBy ? `added_by_doctor_${addedBy}` : "added_on_the_floor",
      CATEGORIES.includes(category) ? category : "lab",
    ],
  );
  return {
    name: rows[0].test_name,
    price: Number(rows[0].price),
    gloss: rows[0].gloss,
    category: rows[0].category,
    created: true,
  };
}

// Everything, active and retired, with what each test has been used for. The
// admin screen needs the retired ones — retiring is how a typo is undone, and a
// list that hides them cannot show that it worked.
export async function listCatalog(db = pool) {
  const { rows } = await db.query(
    `SELECT c.id, c.test_name, ${catalogBasePriceSql("c")} AS price, c.gloss, c.is_active, c.source,
            c.category, c.updated_at, item.id AS service_item_id, item.code AS service_item_code,
            off.code AS off_item_code,
            COALESCE(u.times_ordered, 0)::int AS times_ordered,
            u.last_ordered::text AS last_ordered,
            c.results_as_file, rep.id AS report_id, rep.name AS report_name,
            COALESCE(fields.n, 0)::int AS field_count
       FROM giniflow_test_catalog c
       LEFT JOIN lab_report_catalog rep
         ON rep.id = c.lab_report_id AND COALESCE(rep.is_active, TRUE)
       LEFT JOIN LATERAL (
         WITH RECURSIVE tree AS (
           SELECT f.id, f.input_type, 0 AS depth
             FROM lab_report_tests rt
             JOIN lab_test_catalog f ON f.id = rt.test_id AND COALESCE(f.is_active, TRUE)
            WHERE rt.report_id = rep.id
           UNION ALL
           SELECT c.id, c.input_type, tree.depth + 1
             FROM tree
             JOIN lab_test_catalog c ON c.parent_test_id = tree.id AND COALESCE(c.is_active, TRUE)
            WHERE tree.depth < 4
         )
         SELECT count(DISTINCT id) AS n FROM tree WHERE input_type IS DISTINCT FROM 'group'
       ) fields ON TRUE
       LEFT JOIN service_items item ON item.test_catalog_id = c.id AND item.is_active
       LEFT JOIN service_items off ON off.test_catalog_id = c.id AND NOT off.is_active
       LEFT JOIN (
         SELECT n.test_id,
                COUNT(*) AS times_ordered,
                MAX(o.created_at)::date AS last_ordered
           FROM giniflow_lab_order_tests t
           JOIN giniflow_lab_orders o ON o.id = t.lab_order_id
           JOIN ${CATALOG_NAMES_SQL} n ON n.name = t.test_name
          GROUP BY n.test_id
       ) u ON u.test_id = c.id
      ORDER BY c.is_active DESC, c.test_name`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.test_name,
    price: Number(r.price),
    gloss: r.gloss,
    isActive: r.is_active,
    source: r.source,
    category: r.category || "lab",
    updatedAt: r.updated_at,
    timesOrdered: r.times_ordered,
    lastOrdered: r.last_ordered,
    serviceItemId: r.service_item_id ?? null,
    serviceItemCode: r.service_item_code ?? null,
    offItemCode: r.off_item_code ?? null,
    pricedBy: r.service_item_id ? "service_item" : "catalogue",
    results: {
      status: r.results_as_file ? "file" : r.field_count ? "fields" : "not_set_up",
      reportId: r.report_id == null ? null : String(r.report_id),
      reportName: r.report_name,
      fieldCount: r.field_count,
    },
  }));
}

export async function updateCatalogTest(id, { price, gloss, isActive, category } = {}, db = pool) {
  if (price != null && (!Number.isFinite(Number(price)) || Number(price) < 0)) {
    throw Object.assign(new Error("Price cannot be negative"), { status: 400 });
  }
  if (category != null && !CATEGORIES.includes(category)) {
    throw Object.assign(new Error(`Unknown station: ${category}`), { status: 400 });
  }
  if (price != null) {
    const { rows: priced } = await db.query(
      `SELECT i.code, i.name FROM service_items i
        WHERE i.test_catalog_id = $1 AND i.is_active`,
      [id],
    );
    throw Object.assign(
      new Error(
        priced.length
          ? `This test is priced by the billing item ${priced[0].name} (${priced[0].code}); change its price in Settings → Services`
          : "Test prices are set on the test's billing item; create one in Settings → Services",
      ),
      { status: 409 },
    );
  }
  // Only the NEXT order follows a change of station. `giniflow_lab_orders.kind`
  // is copied from here when the order is raised and never re-read, so a test
  // moved to another station does not drag yesterday's orders across with it —
  // which would take a sample the lab has already drawn off their queue.
  const { rows } = await db.query(
    `UPDATE giniflow_test_catalog c
        SET price = COALESCE($2, price),
            gloss = COALESCE($3, gloss),
            is_active = COALESCE($4, is_active),
            category = COALESCE($5, category),
            source = CASE WHEN $2 IS NULL THEN source ELSE 'priced_by_admin' END,
            updated_at = NOW()
      WHERE id = $1
      RETURNING c.id, c.test_name, ${catalogBasePriceSql("c")} AS price, c.gloss, c.is_active,
                c.source, c.category`,
    [id, price ?? null, gloss ?? null, isActive ?? null, category ?? null],
  );
  if (!rows.length) throw Object.assign(new Error("Test not found"), { status: 404 });
  const r = rows[0];
  return {
    id: r.id,
    name: r.test_name,
    price: Number(r.price),
    gloss: r.gloss,
    isActive: r.is_active,
    source: r.source,
    category: r.category,
  };
}
