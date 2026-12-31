const IST_TODAY_SQL = `(NOW() AT TIME ZONE 'Asia/Kolkata')::date`;

const yearsSql = (dob, on) => `date_part('year', age(${on}::date, ${dob}))::int`;

export const patientAgeSql = (alias = "p", on = IST_TODAY_SQL) =>
  `COALESCE(CASE WHEN ${yearsSql(`${alias}.dob`, on)} BETWEEN 0 AND 120
                 THEN ${yearsSql(`${alias}.dob`, on)} END, ${alias}.age)`;

export const billPatientAgeSql = (bill) =>
  `COALESCE((SELECT ${patientAgeSql("aged", `${bill}.bill_date`)}
               FROM patients aged WHERE aged.id = ${bill}.patient_id), ${bill}.patient_age)`;
