// Lab test packages in the patient app: several billing master tests for one
// price, shown at the top of the app's lab booking sheet. Staff manage them at
// /settings/app. Like app offers they price the app's approximate bill and do
// not change counter bills. allow_offers decides whether an app offer may come
// off a package's price; when it is off only the other tests in the booking
// earn the discount.
import pool from "../../config/db.js";
import { itemRates } from "../billing/priceLine.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

const FIELDS = ["name", "description", "price", "allow_offers", "sort_order", "is_active"];
export const MIN_TESTS = 2;

const PACKAGE_SQL = `
  SELECT p.id, p.name, p.description, p.price::float8 AS price, p.allow_offers, p.sort_order,
         p.is_active, p.created_at, p.updated_at,
         COALESCE(json_agg(json_build_object(
           'service_item_id', i.id, 'name', i.name, 'code', i.code,
           'base_price', i.base_price::float8, 'is_active', i.is_active)
           ORDER BY t.place, i.id) FILTER (WHERE i.id IS NOT NULL), '[]') AS tests
    FROM app_lab_packages p
    LEFT JOIN app_lab_package_tests t ON t.package_id = p.id
    LEFT JOIN service_items i ON i.id = t.service_item_id`;
const PACKAGE_ORDER = "GROUP BY p.id ORDER BY p.sort_order, lower(p.name), p.id";

const READY_TTL_MS = 5 * 60 * 1000;
let ready = { at: 0, ok: false };

// The app asks for packages on every lab booking, so before the migration runs
// it gets an empty list instead of an error.
async function packagesReady(db) {
  if (Date.now() - ready.at < READY_TTL_MS) return ready.ok;
  const { rows } = await db.query(
    `SELECT to_regclass('public.app_lab_package_tests') IS NOT NULL AS ok`,
  );
  ready = { at: Date.now(), ok: rows[0].ok };
  return ready.ok;
}

// A package is sold only while the lab can do every test in it.
const sellable = (pkg) =>
  pkg.is_active && pkg.tests.length >= MIN_TESTS && pkg.tests.every((t) => t.is_active);

export async function listPackages(db = pool) {
  const { rows } = await db.query(`${PACKAGE_SQL} ${PACKAGE_ORDER}`);
  return rows;
}

async function packageById(id, db) {
  const { rows } = await db.query(`${PACKAGE_SQL} WHERE p.id = $1 ${PACKAGE_ORDER}`, [id]);
  if (!rows.length) throw fail(404, "Package not found");
  return rows[0];
}

async function checkTests(ids, db) {
  if (new Set(ids).size !== ids.length) throw fail(400, "A test is in this package twice");
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM service_items
      WHERE id = ANY($1::int[]) AND kind = 'test' AND is_active`,
    [ids],
  );
  if (rows[0].n !== ids.length)
    throw fail(400, "Choose only lab tests that are active in the billing master");
}

const ADD_TESTS = `INSERT INTO app_lab_package_tests (package_id, service_item_id, place)
  SELECT saved.id, v.item_id, v.place::int
    FROM saved, unnest($2::int[]) WITH ORDINALITY AS v(item_id, place)`;

export async function createPackage(input, actorId, db = pool) {
  await checkTests(input.test_ids, db);
  const { rows } = await db.query(
    `WITH saved AS (
       INSERT INTO app_lab_packages (created_by, name, description, price, allow_offers,
                                     sort_order, is_active)
       VALUES ($1, $3, $4, $5, $6,
               COALESCE($7, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM app_lab_packages)), $8)
       RETURNING id),
     tests AS (${ADD_TESTS})
     SELECT id FROM saved`,
    [
      actorId ?? null,
      input.test_ids,
      input.name,
      input.description ?? null,
      input.price,
      input.allow_offers === true,
      input.sort_order ?? null,
      input.is_active === true,
    ],
  );
  return packageById(rows[0].id, db);
}

export async function updatePackage(id, input, db = pool) {
  const current = await packageById(id, db);
  const next = { ...current, ...input };
  const before = current.tests.map((t) => t.service_item_id);
  const ids = input.test_ids ?? before;
  const changed = ids.join() !== before.join();
  if (changed) await checkTests(ids, db);
  await db.query(
    `WITH saved AS (
       UPDATE app_lab_packages
          SET name = $3, description = $4, price = $5, allow_offers = $6, sort_order = $7,
              is_active = $8, updated_at = NOW()
        WHERE id = $1 RETURNING id),
     gone AS (
       DELETE FROM app_lab_package_tests
        WHERE package_id = $1 AND service_item_id <> ALL($2::int[]))
     ${ADD_TESTS}
     ON CONFLICT (package_id, service_item_id) DO UPDATE SET place = EXCLUDED.place`,
    [id, ids, ...FIELDS.map((f) => next[f] ?? null)],
  );
  return packageById(id, db);
}

// Requests keep the package's name and price in their items, so deleting one
// never changes what a patient was already quoted.
export async function deletePackage(id, db = pool) {
  const { rowCount } = await db.query(`DELETE FROM app_lab_packages WHERE id = $1`, [id]);
  if (!rowCount) throw fail(404, "Package not found");
}

const ratesFor = async (packages, category, db) => {
  const ids = [...new Set(packages.flatMap((p) => p.tests.map((t) => t.service_item_id)))];
  const rates = ids.length ? await itemRates(ids, category, db) : new Map();
  return (test) => {
    const rate = Number(rates.get(test.service_item_id)?.rate ?? 0);
    return rate > 0 ? rate : null;
  };
};

// The app's list. list_price is what the tests cost one by one for this
// patient's category, null when any of them has no price. A package that would
// cost the patient more than its tests (a category with low rates) is left out.
export async function packagesForCategory(category, db = pool) {
  if (!(await packagesReady(db))) return [];
  const packages = (await listPackages(db)).filter(sellable);
  const rateOf = await ratesFor(packages, category, db);
  return packages
    .map((p) => {
      const rates = p.tests.map(rateOf);
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        price: p.price,
        list_price: rates.includes(null) ? null : rates.reduce((sum, r) => sum + r, 0),
        allow_offers: p.allow_offers,
        tests: p.tests.map((t) => ({ test_name: t.name, service_item_id: t.service_item_id })),
      };
    })
    .filter((p) => p.list_price == null || p.price <= p.list_price);
}

// Splits the package price over its tests in proportion to their own rates, to
// the paisa, so the lines of a request always add up to the package price.
function shareOut(price, rates) {
  const known = rates.every((r) => r != null);
  const weights = known ? rates : rates.map(() => 1);
  const total = weights.reduce((sum, w) => sum + w, 0);
  const paise = Math.round(price * 100);
  let left = paise;
  return weights.map((weight, i) => {
    const part = i === weights.length - 1 ? left : Math.floor((paise * weight) / total);
    left -= part;
    return part / 100;
  });
}

// The chosen packages as priced request lines. Two packages that share a test
// cannot both be charged in full, so the later one falls back to single tests.
// keepIds are packages already on a request: those stay valid after staff
// switch them off, and one deleted since falls back to single tests too.
export async function packageLines({ packageIds, keep = [], category }, db = pool) {
  const none = { items: [], looseTests: [] };
  const keepIds = new Set(keep.map((k) => k.id));
  const ids = [...new Set([...keepIds, ...packageIds])];
  if (!ids.length) return none;
  const found = (await packagesReady(db)) ? await listPackages(db) : [];
  const byId = new Map(found.map((p) => [p.id, p]));
  const looseTests = [];
  const chosen = [];
  const claimed = new Set();
  for (const id of ids) {
    const pkg = byId.get(id);
    const kept = keepIds.has(id);
    if (!kept && !(pkg && sellable(pkg)))
      throw fail(410, "This package is no longer available. Please choose again.");
    if (!pkg?.tests.length) {
      looseTests.push(...(keep.find((k) => k.id === id)?.tests ?? []));
    } else if (pkg.tests.some((t) => claimed.has(t.service_item_id))) {
      looseTests.push(
        ...pkg.tests.map((t) => ({ test_name: t.name, service_item_id: t.service_item_id })),
      );
    } else {
      pkg.tests.forEach((t) => claimed.add(t.service_item_id));
      chosen.push(pkg);
    }
  }
  const rateOf = await ratesFor(chosen, category, db);
  const items = chosen.flatMap((pkg) => {
    const shares = shareOut(pkg.price, pkg.tests.map(rateOf));
    return pkg.tests.map((t, i) => ({
      test_name: t.name,
      service_item_id: t.service_item_id,
      price: shares[i],
      price_known: true,
      package_id: pkg.id,
      package_name: pkg.name,
      package_offers: pkg.allow_offers,
    }));
  });
  return { items, looseTests };
}
