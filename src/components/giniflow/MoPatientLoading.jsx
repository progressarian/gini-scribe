import "./LoadingRows.css";
import "./MoPatientLoading.css";

const VITALS = 6;
const SECTIONS = [3, 2, 4];

export default function MoPatientLoading() {
  return (
    <div className="ld-rows mo-pl" role="status" aria-busy="true">
      <span className="ld-label">Loading the patient</span>
      <div className="mo-pl__page" aria-hidden="true">
        <div className="sd-header sd-header--compact">
          <span className="shimmer mo-pl__avatar" />
          <div className="mo-pl__who">
            <span className="shimmer mo-pl__name" />
            <span className="shimmer mo-pl__meta" />
          </div>
          <span className="shimmer mo-pl__button" />
        </div>
        <div className="sd-body">
          <div className="dp-sec">
            <span className="shimmer mo-pl__title" />
            <div className="mo-pl__vitals">
              {Array.from({ length: VITALS }, (_, i) => (
                <span key={i} className="shimmer mo-pl__vital" />
              ))}
            </div>
          </div>
          {SECTIONS.map((lines, section) => (
            <div key={section} className="dp-sec">
              <span className="shimmer mo-pl__title" />
              {Array.from({ length: lines }, (_, i) => (
                <span key={i} className="shimmer mo-pl__line" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
