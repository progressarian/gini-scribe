import ReadingValue from "./ReadingValue";
import { dayText } from "./labDisplay";

const NO_DATE = "";

const dayOf = (reading) => reading.day || NO_DATE;

const daysOf = (tests) =>
  [...new Set(tests.flatMap((test) => test.readings.map(dayOf)))].sort((a, b) =>
    b.localeCompare(a),
  );

function DayCell({ readings, latest }) {
  if (!readings.length)
    return (
      <td className="past-rd__none">
        <span aria-label="No reading">—</span>
      </td>
    );
  return (
    <td>
      {readings.map((reading) => (
        <div key={reading.id}>
          <ReadingValue
            reading={reading}
            unit={reading.unit === latest.unit ? "" : reading.unit || "(no unit)"}
          />
          {reading.refRange && reading.refRange !== latest.refRange && (
            <small>Normal {reading.refRange}</small>
          )}
        </div>
      ))}
    </td>
  );
}

function TestRow({ test, days }) {
  const [latest] = test.readings;
  return (
    <tr>
      <th scope="row">
        {test.name}
        {latest.unit && <span> {latest.unit}</span>}
        {latest.refRange && <small>Normal {latest.refRange}</small>}
      </th>
      {days.map((day) => (
        <DayCell
          key={day}
          readings={test.readings.filter((reading) => dayOf(reading) === day)}
          latest={latest}
        />
      ))}
    </tr>
  );
}

export default function ReadingsByDate({ tests }) {
  const days = daysOf(tests);
  return (
    <table className="past-rd past-rd--dates">
      <thead>
        <tr>
          <th scope="col">Test</th>
          {days.map((day) => (
            <th key={day} scope="col">
              {dayText(day)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {tests.map((test) => (
          <TestRow key={test.key} test={test} days={days} />
        ))}
      </tbody>
    </table>
  );
}
