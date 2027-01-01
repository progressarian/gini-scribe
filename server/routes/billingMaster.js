import { Router } from "express";
import { requireCapability } from "../middleware/auth.js";
import { billingRoute } from "./billingHttp.js";
import { validate, validateQuery } from "../middleware/validate.js";
import { CAPABILITIES as CAP, hasCapability } from "../../shared/permissions.js";
import {
  BILLING_FIELD_LABELS,
  billingActiveSchema,
  billingCategoryCopySchema,
  billingCategoryCreateSchema,
  billingCategoryRateDeleteQuerySchema,
  billingCategoryRateSaveSchema,
  billingCategoryRuleCreateSchema,
  billingCategoryRuleUpdateSchema,
  billingCategoryUpdateSchema,
  billingConsultantFeeClearQuerySchema,
  billingConsultantFeeCopySchema,
  billingConsultantFeeGridQuerySchema,
  billingConsultantFeeNotPricedQuerySchema,
  billingConsultantFeeSaveSchema,
  billingDiscountCreateSchema,
  billingDiscountListQuerySchema,
  billingDiscountUpdateSchema,
  billingGroupCreateSchema,
  billingGroupUpdateSchema,
  billingItemAliasCreateSchema,
  billingItemCreateSchema,
  billingItemListQuerySchema,
  billingItemUpdateSchema,
  billingMembershipPlanCreateSchema,
  billingMembershipPlanUpdateSchema,
  billingMembershipSettingsSchema,
  billingListQuerySchema,
  billingPaymentRuleCreateSchema,
  billingPaymentRuleUpdateSchema,
  billingPriceListQuerySchema,
  billingPriceListRenewSchema,
  billingPriceListSaveSchema,
  billingRateGridQuerySchema,
  billingSubgroupCreateSchema,
  billingSubgroupUpdateSchema,
} from "../schemas/index.js";
import { auditContext } from "../services/billing/audit.js";
import { wholeNumber } from "../services/billing/common.js";
import { httpError } from "../services/billing/transaction.js";
import { USAGE_KINDS, whereUsed } from "../services/billing/usage.js";
import * as groups from "../services/billing/serviceGroups.js";
import * as items from "../services/billing/serviceItems.js";
import { updateItemAndLab } from "../services/billing/itemLabMove.js";
import * as aliases from "../services/billing/serviceItemAliases.js";
import { copyCategory } from "../services/billing/categoryCopy.js";
import * as rules from "../services/billing/categoryRules.js";
import * as rates from "../services/billing/categoryRates.js";
import * as priceList from "../services/billing/priceList.js";
import * as paymentRules from "../services/billing/paymentRules.js";
import * as discounts from "../services/billing/discountRules.js";
import * as plans from "../services/billing/membershipPlans.js";
import * as consultantFees from "../services/billing/consultantFees.js";
import { listTaxCodes } from "../services/billing/taxCodes.js";
import {
  createScheme,
  deleteScheme,
  listSchemeTree,
  updateScheme,
} from "../services/patientSchemes.js";
import { masterChanged } from "../services/billing/masterCache.js";

const router = Router();
const BASE = "/billing/master";
const master = requireCapability(CAP.BILLING_MASTER);

const run = billingRoute;

router.use(BASE, (req, res, next) => {
  if (req.method !== "GET") res.on("finish", masterChanged);
  next();
});

const idParam = (req, name = "id") => {
  const id = wholeNumber(req.params[name], "Id", { min: 1 });
  if (id === undefined) throw httpError(400, "Id is required");
  return id;
};

const codeParam = (req) => {
  const code = String(req.params.code || "").trim();
  if (!/^[a-z0-9_]{2,32}$/.test(code)) throw httpError(400, "That isn't a valid category code");
  return code;
};

const ctx = (req) => auditContext(req);

const CAP_FIELD = "daily_cap";
const setsCap = (body, { blankIsNone }) =>
  Object.hasOwn(body ?? {}, CAP_FIELD) &&
  !(blankIsNone && (body[CAP_FIELD] === null || body[CAP_FIELD] === ""));
const guardCap = (req, options) => {
  if (setsCap(req.body, options) && !hasCapability(req.doctor?.role, CAP.ADMIN)) {
    throw httpError(403, "Only an admin can change a category's patients-per-day limit");
  }
};
const activeOnly = (req) => req.query.activeOnly === true;

router.get(
  `${BASE}/groups`,
  master,
  validateQuery(billingListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing groups list", 200, (req) => groups.listGroups({ activeOnly: activeOnly(req) })),
);
router.post(
  `${BASE}/groups`,
  master,
  validate(billingGroupCreateSchema, BILLING_FIELD_LABELS),
  run("Billing group create", 201, (req) => groups.createGroup(req.body, ctx(req))),
);
router.patch(
  `${BASE}/groups/:id`,
  master,
  validate(billingGroupUpdateSchema, BILLING_FIELD_LABELS),
  run("Billing group update", 200, (req) => groups.updateGroup(idParam(req), req.body, ctx(req))),
);
router.put(
  `${BASE}/groups/:id/active`,
  master,
  validate(billingActiveSchema, BILLING_FIELD_LABELS),
  run("Billing group active", 200, (req) =>
    groups.setGroupActive(idParam(req), req.body.is_active, ctx(req)),
  ),
);
router.delete(
  `${BASE}/groups/:id`,
  master,
  run("Billing group delete", 200, (req) => groups.deleteGroup(idParam(req), ctx(req))),
);

router.post(
  `${BASE}/subgroups`,
  master,
  validate(billingSubgroupCreateSchema, BILLING_FIELD_LABELS),
  run("Billing subgroup create", 201, (req) => groups.createSubgroup(req.body, ctx(req))),
);
router.patch(
  `${BASE}/subgroups/:id`,
  master,
  validate(billingSubgroupUpdateSchema, BILLING_FIELD_LABELS),
  run("Billing subgroup update", 200, (req) =>
    groups.updateSubgroup(idParam(req), req.body, ctx(req)),
  ),
);
router.put(
  `${BASE}/subgroups/:id/active`,
  master,
  validate(billingActiveSchema, BILLING_FIELD_LABELS),
  run("Billing subgroup active", 200, (req) =>
    groups.setSubgroupActive(idParam(req), req.body.is_active, ctx(req)),
  ),
);
router.delete(
  `${BASE}/subgroups/:id`,
  master,
  run("Billing subgroup delete", 200, (req) => groups.deleteSubgroup(idParam(req), ctx(req))),
);

router.get(
  `${BASE}/tax-codes`,
  master,
  validateQuery(billingListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing tax codes list", 200, (req) => listTaxCodes({ activeOnly: activeOnly(req) })),
);

router.get(
  `${BASE}/items`,
  master,
  validateQuery(billingItemListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing items list", 200, (req) => items.listItems(req.query)),
);
router.get(
  `${BASE}/items/choices`,
  master,
  run("Billing item choices", 200, () => items.itemChoices()),
);
router.get(
  `${BASE}/items/not-priced`,
  master,
  run("Billing not priced", 200, () => items.notPricedList()),
);
router.get(
  `${BASE}/items/:id/price-history`,
  master,
  run("Billing price history", 200, (req) => items.priceHistory(idParam(req))),
);
router.get(
  `${BASE}/items/:id/aliases`,
  master,
  run("Billing item aliases", 200, (req) => aliases.listAliases(idParam(req))),
);
router.post(
  `${BASE}/items/:id/aliases`,
  master,
  validate(billingItemAliasCreateSchema, BILLING_FIELD_LABELS),
  run("Billing item alias add", 201, (req) => aliases.addAlias(idParam(req), req.body, ctx(req))),
);
router.delete(
  `${BASE}/items/:id/aliases/:aliasId`,
  master,
  run("Billing item alias remove", 200, (req) =>
    aliases.removeAlias(idParam(req), idParam(req, "aliasId"), ctx(req)),
  ),
);
router.post(
  `${BASE}/items`,
  master,
  validate(billingItemCreateSchema, BILLING_FIELD_LABELS),
  run("Billing item create", 201, (req) => items.createItem(req.body, ctx(req))),
);
router.patch(
  `${BASE}/items/:id`,
  master,
  validate(billingItemUpdateSchema, BILLING_FIELD_LABELS),
  run("Billing item update", 200, (req) => updateItemAndLab(idParam(req), req.body, ctx(req))),
);
router.put(
  `${BASE}/items/:id/active`,
  master,
  validate(billingActiveSchema, BILLING_FIELD_LABELS),
  run("Billing item active", 200, (req) =>
    items.setItemActive(idParam(req), req.body.is_active, ctx(req)),
  ),
);
router.delete(
  `${BASE}/items/:id`,
  master,
  run("Billing item delete", 200, (req) => items.deleteItem(idParam(req), ctx(req))),
);

router.get(
  `${BASE}/categories`,
  master,
  validateQuery(billingListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing categories list", 200, (req) => listSchemeTree({ all: !activeOnly(req) })),
);
router.post(
  `${BASE}/categories`,
  master,
  validate(billingCategoryCreateSchema, BILLING_FIELD_LABELS),
  run("Billing category create", 201, (req) => {
    guardCap(req, { blankIsNone: true });
    return createScheme(req.body, undefined, ctx(req));
  }),
);
router.post(
  `${BASE}/categories/:code/copy`,
  master,
  validate(billingCategoryCopySchema, BILLING_FIELD_LABELS),
  run("Billing category copy", 201, (req) =>
    copyCategory(
      codeParam(req),
      req.body,
      { canSetCap: hasCapability(req.doctor?.role, CAP.ADMIN) },
      ctx(req),
    ),
  ),
);
router.patch(
  `${BASE}/categories/:code`,
  master,
  validate(billingCategoryUpdateSchema, BILLING_FIELD_LABELS),
  run("Billing category update", 200, (req) => {
    guardCap(req, { blankIsNone: false });
    return updateScheme(codeParam(req), req.body, undefined, ctx(req));
  }),
);
router.delete(
  `${BASE}/categories/:code`,
  master,
  run("Billing category delete", 200, (req) => deleteScheme(codeParam(req), undefined, ctx(req))),
);

router.get(
  `${BASE}/category-rules`,
  master,
  validateQuery(billingListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing category rules list", 200, (req) =>
    rules.listRules({ schemeCode: req.query.schemeCode, activeOnly: activeOnly(req) }),
  ),
);
router.post(
  `${BASE}/category-rules`,
  master,
  validate(billingCategoryRuleCreateSchema, BILLING_FIELD_LABELS),
  run("Billing category rule create", 201, (req) => rules.createRule(req.body, ctx(req))),
);
router.patch(
  `${BASE}/category-rules/:id`,
  master,
  validate(billingCategoryRuleUpdateSchema, BILLING_FIELD_LABELS),
  run("Billing category rule update", 200, (req) =>
    rules.updateRule(idParam(req), req.body, ctx(req)),
  ),
);
router.put(
  `${BASE}/category-rules/:id/active`,
  master,
  validate(billingActiveSchema, BILLING_FIELD_LABELS),
  run("Billing category rule active", 200, (req) =>
    rules.setRuleActive(idParam(req), req.body.is_active, ctx(req)),
  ),
);
router.delete(
  `${BASE}/category-rules/:id`,
  master,
  run("Billing category rule delete", 200, (req) => rules.deleteRule(idParam(req), ctx(req))),
);

router.get(
  `${BASE}/category-rates/:code`,
  master,
  validateQuery(billingRateGridQuerySchema, BILLING_FIELD_LABELS),
  run("Billing category rates grid", 200, (req) => rates.rateGrid(codeParam(req), req.query)),
);
router.get(
  `${BASE}/category-rates/:code/items/:itemId`,
  master,
  run("Billing category rate history", 200, (req) =>
    rates.rateHistory({ schemeCode: codeParam(req), itemId: idParam(req, "itemId") }),
  ),
);
router.put(
  `${BASE}/category-rates`,
  master,
  validate(billingCategoryRateSaveSchema, BILLING_FIELD_LABELS),
  run("Billing category rate save", 200, (req) => rates.saveRate(req.body, ctx(req))),
);
router.get(
  `${BASE}/price-list`,
  master,
  validateQuery(billingPriceListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing price list", 200, (req) => priceList.priceList(req.query)),
);
router.put(
  `${BASE}/price-list`,
  master,
  validate(billingPriceListSaveSchema, BILLING_FIELD_LABELS),
  run("Billing price list save", 200, (req) => priceList.savePriceList(req.body, ctx(req))),
);
router.post(
  `${BASE}/price-list/renew`,
  master,
  validate(billingPriceListRenewSchema, BILLING_FIELD_LABELS),
  run("Billing price list renew", 200, (req) => priceList.renewEndingRates(req.body, ctx(req))),
);
router.delete(
  `${BASE}/category-rates/:code/items/:itemId/:validFrom`,
  master,
  validateQuery(billingCategoryRateDeleteQuerySchema, BILLING_FIELD_LABELS),
  run("Billing category rate delete", 200, (req) =>
    rates.deleteRate(
      {
        scheme_code: codeParam(req),
        service_item_id: idParam(req, "itemId"),
        valid_from: req.params.validFrom,
        ...(req.query.reopen_previous === undefined
          ? {}
          : { reopen_previous: req.query.reopen_previous }),
      },
      ctx(req),
    ),
  ),
);

router.get(
  `${BASE}/payment-rules`,
  master,
  validateQuery(billingListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing payment rules list", 200, (req) =>
    paymentRules.listPaymentRules({
      schemeCode: req.query.schemeCode,
      activeOnly: activeOnly(req),
    }),
  ),
);
router.post(
  `${BASE}/payment-rules`,
  master,
  validate(billingPaymentRuleCreateSchema, BILLING_FIELD_LABELS),
  run("Billing payment rule create", 201, (req) =>
    paymentRules.createPaymentRule(req.body, ctx(req)),
  ),
);
router.patch(
  `${BASE}/payment-rules/:id`,
  master,
  validate(billingPaymentRuleUpdateSchema, BILLING_FIELD_LABELS),
  run("Billing payment rule update", 200, (req) =>
    paymentRules.updatePaymentRule(idParam(req), req.body, ctx(req)),
  ),
);
router.put(
  `${BASE}/payment-rules/:id/active`,
  master,
  validate(billingActiveSchema, BILLING_FIELD_LABELS),
  run("Billing payment rule active", 200, (req) =>
    paymentRules.setPaymentRuleActive(idParam(req), req.body.is_active, ctx(req)),
  ),
);
router.delete(
  `${BASE}/payment-rules/:id`,
  master,
  run("Billing payment rule delete", 200, (req) =>
    paymentRules.deletePaymentRule(idParam(req), ctx(req)),
  ),
);

router.get(
  `${BASE}/discounts`,
  master,
  validateQuery(billingDiscountListQuerySchema, BILLING_FIELD_LABELS),
  run("Billing discounts list", 200, (req) =>
    discounts.listDiscountRulesWithUsage({
      activeOnly: activeOnly(req),
      method: req.query.method,
    }),
  ),
);
router.post(
  `${BASE}/discounts`,
  master,
  validate(billingDiscountCreateSchema, BILLING_FIELD_LABELS),
  run("Billing discount create", 201, (req) => discounts.createDiscountRule(req.body, ctx(req))),
);
router.patch(
  `${BASE}/discounts/:id`,
  master,
  validate(billingDiscountUpdateSchema, BILLING_FIELD_LABELS),
  run("Billing discount update", 200, (req) =>
    discounts.updateDiscountRule(idParam(req), req.body, ctx(req)),
  ),
);
router.get(
  `${BASE}/membership-plans`,
  master,
  run("Membership plans", 200, () => plans.listPlans()),
);
router.post(
  `${BASE}/membership-plans`,
  master,
  validate(billingMembershipPlanCreateSchema, BILLING_FIELD_LABELS),
  run("Membership plan create", 201, (req) => plans.createPlan(req.body, ctx(req))),
);
router.put(
  `${BASE}/membership-plans/:id`,
  master,
  validate(billingMembershipPlanUpdateSchema, BILLING_FIELD_LABELS),
  run("Membership plan update", 200, (req) => plans.updatePlan(idParam(req), req.body, ctx(req))),
);
router.put(
  `${BASE}/membership-plans/:id/active`,
  master,
  validate(billingActiveSchema, BILLING_FIELD_LABELS),
  run("Membership plan active", 200, (req) =>
    plans.setPlanActive(idParam(req), req.body.is_active, ctx(req)),
  ),
);
router.get(
  `${BASE}/membership-settings`,
  master,
  run("Membership settings", 200, () => plans.membershipSettings()),
);
router.put(
  `${BASE}/membership-settings`,
  master,
  validate(billingMembershipSettingsSchema, BILLING_FIELD_LABELS),
  run("Membership settings update", 200, (req) => plans.setMembershipSettings(req.body, ctx(req))),
);
router.put(
  `${BASE}/discounts/:id/active`,
  master,
  validate(billingActiveSchema, BILLING_FIELD_LABELS),
  run("Billing discount active", 200, (req) =>
    discounts.setDiscountRuleActive(idParam(req), req.body.is_active, ctx(req)),
  ),
);
router.delete(
  `${BASE}/discounts/:id`,
  master,
  run("Billing discount delete", 200, (req) =>
    discounts.deleteDiscountRule(idParam(req), ctx(req)),
  ),
);

router.get(
  `${BASE}/consultant-fees`,
  master,
  validateQuery(billingConsultantFeeGridQuerySchema, BILLING_FIELD_LABELS),
  run("Billing consultant fees grid", 200, (req) => consultantFees.consultantFeeGrid(req.query)),
);
router.get(
  `${BASE}/consultant-fees/not-priced`,
  master,
  validateQuery(billingConsultantFeeNotPricedQuerySchema, BILLING_FIELD_LABELS),
  run("Billing consultant fees not priced", 200, (req) =>
    consultantFees.consultantFeeNotPriced(req.query),
  ),
);
router.put(
  `${BASE}/consultant-fees`,
  master,
  validate(billingConsultantFeeSaveSchema, BILLING_FIELD_LABELS),
  run("Billing consultant fee save", 200, (req) =>
    consultantFees.saveConsultantFee(req.body, ctx(req)),
  ),
);
router.delete(
  `${BASE}/consultant-fees/:code/items/:itemId`,
  master,
  validateQuery(billingConsultantFeeClearQuerySchema, BILLING_FIELD_LABELS),
  run("Billing consultant fee clear", 200, (req) =>
    consultantFees.clearConsultantFee(
      {
        scheme_code: codeParam(req),
        service_item_id: idParam(req, "itemId"),
        date: req.query.date,
      },
      ctx(req),
    ),
  ),
);
router.post(
  `${BASE}/consultant-fees/copy`,
  master,
  validate(billingConsultantFeeCopySchema, BILLING_FIELD_LABELS),
  run("Billing consultant fees copy", 200, (req) =>
    consultantFees.copyConsultantFees(req.body, ctx(req)),
  ),
);

router.get(
  `${BASE}/usage/:kind/:key`,
  master,
  run("Billing where used", 200, (req) => {
    if (!Object.hasOwn(USAGE_KINDS, req.params.kind)) {
      throw httpError(400, "Unknown kind");
    }
    const key =
      req.params.kind === "category"
        ? codeParam({ params: { code: req.params.key } })
        : idParam(req, "key");
    return whereUsed(req.params.kind, key);
  }),
);

export default router;
