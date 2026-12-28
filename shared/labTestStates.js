export const TEST_PILL = {
  in: "in",
  review: "review",
  running: "running",
  missing: "missing",
  outside: "outside",
  idle: "idle",
};

const LEAST_DONE_FIRST = [
  TEST_PILL.missing,
  TEST_PILL.outside,
  TEST_PILL.idle,
  TEST_PILL.running,
  TEST_PILL.review,
  TEST_PILL.in,
];

const pillsFor = (names, { reported, finished, outside, running, progress, finishedStates }) => {
  const found = new Map((progress?.tests || []).map((test) => [test.name, test]));
  return names.map((name) => {
    const { state = finishedStates?.[name], got = 0, total = 0 } = found.get(name) || {};
    const pill = (value) => ({ name, state: value, got, total });
    if (reported || state === "in") return pill(TEST_PILL.in);
    if (state === "review") return pill(TEST_PILL.review);
    if (finished) return pill(TEST_PILL.missing);
    if (outside) return pill(TEST_PILL.outside);
    if (running || state === "partial") return pill(TEST_PILL.running);
    return pill(TEST_PILL.idle);
  });
};

export const orderTestPills = (order) => {
  const finished = order.sampleStatus === "uploaded";
  const pills = pillsFor(
    order.tests.map((test) => test.name),
    {
      reported: finished && !!order.reportUrl,
      finished,
      outside: order.sampleStatus === "sent_outside",
      running: ["processing", "results_ready"].includes(order.sampleStatus),
      progress: order.resultProgress,
      finishedStates: order.finishedStates,
    },
  );
  if (order.outsourced) return pills;
  return pills.map((pill, index) => {
    const test = order.tests[index];
    if (!test.outsourced) return pill;
    return { ...pill, state: test.outsideUploadedAt ? TEST_PILL.in : TEST_PILL.outside };
  });
};

export const caseTestPills = (row) => {
  const byName = new Map();
  for (const item of row.caseList) {
    const pills = pillsFor(item.tests || [], {
      reported: item.reported || item.hasReport,
      finished: (item.actions || []).some((action) => action.action === "report_uploaded"),
      outside: item.sentOutside,
      running: ["processing", "results"].includes(item.stage?.key),
      progress: item.resultProgress,
      finishedStates: item.finishedStates,
    });
    for (const pill of pills) {
      const seen = byName.get(pill.name);
      if (!seen || LEAST_DONE_FIRST.indexOf(pill.state) < LEAST_DONE_FIRST.indexOf(seen.state))
        byName.set(pill.name, pill);
    }
  }
  return row.tests.map((name) => byName.get(name) || { name, state: TEST_PILL.idle });
};

export const untrackedTestPills = (names) => names.map((name) => ({ name, state: TEST_PILL.idle }));

export const testsDoneCount = (orders, caseRows) => {
  const pills = [...orders.flatMap(orderTestPills), ...caseRows.flatMap(caseTestPills)];
  return {
    done: pills.filter((pill) => pill.state === TEST_PILL.in).length,
    total: pills.length,
  };
};
