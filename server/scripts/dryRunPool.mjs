import pool from "../config/db.js";

const isCommit = (text) => /^\s*commit\b/i.test(text);
const isRead = (text) => /^\s*(select|with)\b/i.test(text);
const textOf = (query) => (typeof query === "string" ? query : query.text);

export const oneLine = (text, width = 110) => text.replace(/\s+/g, " ").trim().slice(0, width);

export function dryRunPool(log) {
  const timed = async (source, args, shown) => {
    const startedAt = performance.now();
    try {
      return await source.query(...args);
    } finally {
      log.push({ ms: performance.now() - startedAt, text: shown });
    }
  };
  return {
    connect: async () => {
      const source = await pool.connect();
      return {
        source,
        query: (...args) => {
          const text = textOf(args[0]);
          return isCommit(text)
            ? timed(source, ["ROLLBACK"], "ROLLBACK")
            : timed(source, args, text);
        },
        release: () => source.release(),
      };
    },
    query: (...args) => {
      const text = textOf(args[0]);
      if (!isRead(text))
        throw new Error("A write outside the transaction was refused in this dry run");
      return timed(pool, args, text);
    },
  };
}

export function printRun(name, log, totalMs) {
  const inStatements = log.reduce((sum, entry) => sum + entry.ms, 0);
  console.log(`\n${name}: ${log.length} statements, ${totalMs.toFixed(0)} ms total`);
  console.log(`  in statements ${inStatements.toFixed(0)} ms`);
  log.forEach((entry, index) =>
    console.log(
      `  ${String(index + 1).padStart(3)} ${entry.ms.toFixed(0).padStart(5)} ms  ${oneLine(entry.text)}`,
    ),
  );
}

export const closePool = () => pool.end();
