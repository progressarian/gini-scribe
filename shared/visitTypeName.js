export const FOLLOW_UP = "Follow-Up";

const FOLLOW_UP_SPELLING = "^[[:space:]]*follow[ _-]*up[[:space:]]*$";

export const visitTypeName = (visitType) =>
  /^\s*follow[ _-]*up\s*$/i.test(visitType || "") ? FOLLOW_UP : visitType;

export const visitTypeNameSql = (expr) =>
  `(CASE WHEN ${expr} ~* '${FOLLOW_UP_SPELLING}' THEN '${FOLLOW_UP}' ELSE btrim(${expr}) END)`;
