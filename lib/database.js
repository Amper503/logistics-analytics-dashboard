'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');

const statement = fs.readFileSync(path.join(__dirname, '../sql/ordenes.sql'), 'utf8');

function createSource(env = process.env) {
  let poolPromise;
  const configured = Boolean(env.SYNAPSE_SERVER && env.SYNAPSE_DB && env.SYNAPSE_USER && env.SYNAPSE_PASSWORD);
  const config = {
    server: env.SYNAPSE_SERVER,
    database: env.SYNAPSE_DB,
    user: env.SYNAPSE_USER, password: env.SYNAPSE_PASSWORD,
    options: { encrypt: true, trustServerCertificate: false, useUTC: true },
    pool: { min: 0, max: 2, idleTimeoutMillis: 60000 },
    connectionTimeout: 30000, requestTimeout: 180000
  };

  async function getPool() {
    if (!configured) throw Object.assign(new Error('Faltan las variables de conexión.'), { code: 'CONFIG' });
    if (!poolPromise) {
      const pool = new sql.ConnectionPool(config);
      const connecting = pool.connect().catch(error => {
        if (poolPromise === connecting) poolPromise = undefined;
        throw error;
      });
      pool.on('error', () => { if (poolPromise === connecting) poolPromise = undefined; });
      poolPromise = connecting;
    }
    return poolPromise;
  }

  async function* rows(range) {
    const pool = await getPool();
    const request = pool.request()
      .input('desde', sql.Date, new Date(range.from + 'T00:00:00Z'))
      .input('hasta', sql.Date, new Date(range.to + 'T00:00:00Z'));
    const stream = request.toReadableStream({ highWaterMark: 256 });
    const completion = request.query(statement).catch(error => stream.destroy(error));
    try {
      yield* stream;
      await completion;
    } finally {
      if (!stream.readableEnded) request.cancel();
      stream.destroy();
    }
  }
  return { configured, rows, close: async () => { if (poolPromise) await (await poolPromise).close(); } };
}

module.exports = { createSource, statement };
