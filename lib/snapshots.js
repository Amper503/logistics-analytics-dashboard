'use strict';

const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { createGzip } = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { computeOrderPdv } = require('./pdv');

const protocol = 'demo-pdv/6.2';

function publicError(error) {
  const code = error.code;
  if (code === 'CONFIG') return 'Configura SYNAPSE_USER y SYNAPSE_PASSWORD en el servicio de Render.';
  if (code === 'ELOGIN') return 'Azure rechazó el inicio de sesión. Revisa el usuario y la contraseña en Render.';
  if (code === 'SUR_CONFLICT') return error.message;
  if (code === 'ETIMEOUT') return 'Azure no completó la consulta a tiempo. Revisa su duración y el acceso de red.';
  if (code === 'EREQUEST') return 'Azure rechazó la consulta de órdenes. Revisa el error SQL en los registros de Render.';
  return 'No se pudo leer Azure. Revisa el servidor, la base y el acceso de red desde Render.';
}

async function collect(rows, now) {
  const hash = crypto.createHash('sha256');
  const checkedAt = new Date(now()).toISOString();
  let count = 0;
  async function* json() {
    yield '{"protocol":' + JSON.stringify(protocol) + ',"lastUpdated":' + JSON.stringify(checkedAt) + ',"ordenes":[';
    let chunk = '';
    for await (const raw of rows) {
      chunk += (count++ ? ',' : '') + JSON.stringify(computeOrderPdv(raw));
      if (chunk.length >= 65536) {
        hash.update(chunk);
        yield chunk;
        chunk = '';
      }
    }
    hash.update(chunk);
    yield chunk + ']}';
  }
  const parts = [];
  await pipeline(Readable.from(json()), createGzip({ level: 3 }), async function consume(stream) {
    for await (const part of stream) parts.push(part);
  });
  return { count, checkedAt: new Date(now()).toISOString(), etag: '"' + hash.digest('base64url') + '"', buffer: Buffer.concat(parts) };
}

function createSnapshots(source, { interval = 10000, now = Date.now, logger = console, capacity = 3 } = {}) {
  const entries = new Map();
  function read(range) {
    const key = range.from + '/' + range.to;
    let entry = entries.get(key);
    if (!entry) {
      if (entries.size >= capacity) {
        const idle = [...entries].find(([, item]) => !item.pending);
        if (!idle) return null;
        entries.delete(idle[0]);
      }
      entry = { range, nextAt: 0, snapshot: null, error: null, pending: null };
    }
    entries.delete(key);
    entries.set(key, entry);
    if (!entry.pending && now() >= entry.nextAt) {
      entry.pending = collect(source.rows(range), now)
        .then(snapshot => { entry.snapshot = snapshot; entry.error = null; })
        .catch(error => {
          entry.error = publicError(error);
          logger.error('[PDV]', error.code || 'DATABASE', error.number || '', error.code === 'EREQUEST' ? error.message : entry.error);
        })
        .finally(() => { entry.nextAt = now() + interval; entry.pending = null; });
    }
    return entry;
  }
  function status(range) {
    if (range) return entries.get(range.from + '/' + range.to);
    return [...entries.values()].at(-1);
  }
  return { read, status };
}

module.exports = { createSnapshots, protocol };
