import { LAB_SIDE } from "../../../shared/labRoute.js";

export const LAB_ROUTE_OUTSIDE_SQL = (route, fallback) =>
  `CASE WHEN ${route} IS NULL THEN COALESCE(${fallback}, FALSE) ELSE ${route} = '${LAB_SIDE.OUTSIDE}' END`;
