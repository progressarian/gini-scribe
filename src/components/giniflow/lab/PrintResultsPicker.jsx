import Checkbox from "../../ui/Checkbox";

export const resultKey = (test, result) => JSON.stringify([test, result]);

export default function PrintResultsPicker({ tests, results, leftOut, onChange }) {
  const tick = (key, on) => {
    const next = new Set(leftOut);
    if (on) next.delete(key);
    else next.add(key);
    onChange(next);
  };
  return (
    <>
      {tests.map((test) => (
        <fieldset key={test} className="prw__results">
          <legend>{test}</legend>
          {(results[test] || []).map((result) => {
            const key = resultKey(test, result);
            return (
              <label key={key} className="prw__test">
                <Checkbox checked={!leftOut.has(key)} onChange={(on) => tick(key, on)} />
                <span>{result}</span>
              </label>
            );
          })}
        </fieldset>
      ))}
      <p className="prw__note">
        Untick a result to leave it out of this print only. Results turned off in Lab settings are
        not listed.
      </p>
    </>
  );
}
