import { one, query } from "../../helpers/db.mjs";
import { discountCode, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import { HOME_COLLECTION_CODE, PATHOLOGY_GROUP_CODE } from "../../../shared/billingVocab.js";

export async function setUpLab(tag) {
  const ids = await setUp(tag);
  try {
    return await addLab(ids, tag);
  } catch (error) {
    await tearDownLab(ids);
    throw error;
  }
}

async function addLab(ids, tag) {
  const found = await one(`SELECT id FROM service_groups WHERE code = $1`, [PATHOLOGY_GROUP_CODE]);
  const group =
    found ??
    (await one(`INSERT INTO service_groups (code, name) VALUES ($1, 'Pathology') RETURNING id`, [
      PATHOLOGY_GROUP_CODE,
    ]));
  ids.labGroup = group.id;
  ids.madeGroup = !found;
  ids.labSubgroup = (
    await one(
      `INSERT INTO service_subgroups (group_id, code, name) VALUES ($1, $2, $2) RETURNING id`,
      [group.id, `P4LAB-${tag}`],
    )
  ).id;
  const item = async (code, name, price, extra = {}) =>
    (
      await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, price_per_patient)
         VALUES ($1, $2, $3, $4, 'procedure', $5) RETURNING id`,
        [`P4-${code}-${tag}`, `${name} ${tag}`, ids.labSubgroup, price, Boolean(extra.perPatient)],
      )
    ).id;
  await query(`UPDATE service_items SET subgroup_id = $2 WHERE id = $1`, [
    ids.hba1c,
    ids.labSubgroup,
  ]);
  ids.cbc = await item("CBC", "CBC", 400);
  ids.lipid = await item("LIP", "Lipid", 600);
  ids.perPatient = await item("PP", "Special panel", 0, { perPatient: true });
  ids.pack = await item("PACK", "Lab package", 700);
  await query(
    `INSERT INTO service_item_package_parts (package_item_id, part_item_id)
     VALUES ($1, $2), ($1, $3)`,
    [ids.pack, ids.cbc, ids.lipid],
  );
  ids.madeHome = !(await one(`SELECT 1 AS x FROM discount_rules WHERE lower(code) = lower($1)`, [
    HOME_COLLECTION_CODE,
  ]));
  if (!ids.madeHome) throw new Error(`${HOME_COLLECTION_CODE} already exists in the test database`);
  await discountCode(ids, HOME_COLLECTION_CODE, { value: 10, group_ids: [ids.labGroup] });
  ids.coupon = `LAB20${tag}`.toUpperCase();
  ids.senior = `OLD15${tag}`.toUpperCase();
  await discountCode(ids, ids.coupon, { value: 20, service_item_ids: [ids.cbc] });
  await discountCode(ids, ids.senior, {
    kind: "flat",
    value: 50,
    applies_per: "bill",
    min_age: 60,
  });
  return ids;
}

export async function tearDownLab(ids) {
  if (!ids) return;
  await query(`DELETE FROM service_item_package_parts WHERE package_item_id = $1`, [
    ids.pack ?? null,
  ]);
  await tearDown(ids);
  await query(`DELETE FROM service_subgroups WHERE id = $1`, [ids.labSubgroup ?? null]);
  if (ids.madeGroup) await query(`DELETE FROM service_groups WHERE id = $1`, [ids.labGroup]);
}
