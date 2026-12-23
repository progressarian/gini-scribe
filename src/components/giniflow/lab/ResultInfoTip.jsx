import { Fragment } from "react";
import InfoTip from "../../ui/InfoTip";
import { time } from "./analyzerDisplay";

export default function ResultInfoTip({ result, calculated = false }) {
  const facts = calculated
    ? [["Formula", result.formula]]
    : [
        ["Code", result.hostCode],
        ["Analyzer", result.analyzerName],
        ["Measured", time(result.measuredAt || result.receivedAt)],
        ["Formula", result.formula],
      ];
  return (
    <InfoTip label={result.testName || `code ${result.hostCode}`}>
      <dl className="arv-info">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <Fragment key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
      </dl>
      {calculated ? (
        <p className="arv-info__note">
          Worked out by Scribe. It is saved by itself once every {result.panelName} value is
          verified.
        </p>
      ) : result.formula ? (
        <p className="arv-info__note">Scribe saves the value worked out from the formula.</p>
      ) : null}
    </InfoTip>
  );
}
