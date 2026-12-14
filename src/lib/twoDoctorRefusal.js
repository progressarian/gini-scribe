export const isTwoDoctorRefusal = (err) => err?.response?.data?.code === "two_doctor_visit";

export const refusalOr = (err, fallback) =>
  isTwoDoctorRefusal(err) ? err.response.data.error : fallback;
