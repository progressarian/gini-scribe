export const patientAgeSql = (alias = "p") =>
  `COALESCE(${alias}.age, date_part('year', age(${alias}.dob))::int)`;
