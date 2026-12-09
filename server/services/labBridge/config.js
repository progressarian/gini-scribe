import pool from "../../config/db.js";

export async function bridgeConfig(bridgeId, db = pool) {
  const { rows: bridges } = await db.query(`SELECT config_version FROM lab_bridges WHERE id = $1`, [
    bridgeId,
  ]);
  const { rows } = await db.query(
    `SELECT a.id, a.name, a.section, a.transport, a.port, a.host, a.baud, a.data_bits,
            a.parity, a.stop_bits, a.mode,
            m.code AS model_code, m.driver, m.supports_host_query, m.max_barcode_length, m.no_order_reply,
            m.query_timeout_s,
            COALESCE((SELECT array_agg(t.host_code ORDER BY t.host_code)
                        FROM lab_analyzer_test_map t
                       WHERE t.model_id = m.id AND t.is_active AND t.qualitative), '{}')
              AS qualitative_codes
       FROM lab_analyzers a
       JOIN lab_analyzer_models m ON m.id = a.model_id
      WHERE a.bridge_id = $1 AND a.is_active AND m.is_active
      ORDER BY a.id`,
    [bridgeId],
  );
  return {
    configVersion: bridges[0]?.config_version ?? 0,
    analyzers: rows.map((row) => ({
      id: row.id,
      name: row.name,
      section: row.section,
      mode: row.mode === "host_query" && !row.supports_host_query ? "results_only" : row.mode,
      model: {
        code: row.model_code,
        driver: row.driver,
        maxBarcodeLength: row.max_barcode_length,
        queryTimeoutS: row.query_timeout_s,
        noOrderReply: row.no_order_reply,
      },
      line: {
        transport: row.transport,
        port: row.port,
        host: row.host,
        baud: row.baud,
        dataBits: row.data_bits,
        parity: row.parity,
        stopBits: row.stop_bits,
      },
      qualitativeCodes: row.qualitative_codes,
    })),
  };
}

export async function bumpConfigVersion(db, { bridgeIds = null, modelId = null } = {}) {
  await db.query(
    `UPDATE lab_bridges b SET config_version = config_version + 1, updated_at = now()
      WHERE ($1::int[] IS NOT NULL AND b.id = ANY($1::int[]))
         OR ($2::int IS NOT NULL AND EXISTS (
               SELECT 1 FROM lab_analyzers a
                WHERE a.bridge_id = b.id AND a.model_id = $2::int AND a.is_active))`,
    [bridgeIds, modelId],
  );
}
