import { memo, useEffect, useState } from "react";
import api from "../../services/api";
import PostVisitSummary from "./PostVisitSummary";

const VisitBrief = memo(function VisitBrief({ patientId, appointmentId, patient, doctor }) {
  const [postData, setPostData] = useState(null);

  useEffect(() => {
    if (!patientId) return;
    let cancelled = false;
    setPostData(null);
    const url = appointmentId
      ? `/api/patients/${patientId}/post-visit-summary?appointmentId=${appointmentId}`
      : `/api/patients/${patientId}/post-visit-summary`;
    api
      .get(url)
      .then(({ data }) => {
        if (!cancelled) setPostData(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [patientId, appointmentId]);

  if (!postData?.ready || !postData?.narrative) return null;

  return (
    <PostVisitSummary
      patientId={patientId}
      appointmentId={appointmentId}
      patient={patient}
      doctor={doctor}
      prefetched={postData}
    />
  );
});

export default VisitBrief;
