'use strict';

const express = require('express');
const path = require('node:path');
const { Readable } = require('node:stream');
const { createGunzip } = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { createSource } = require('./lib/database');
const { createSnapshots, protocol } = require('./lib/snapshots');

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01' || value > '9999-12-30') return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function dateRange(query) {
  if (query.from === undefined && query.to === undefined) {
    const to = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' }).format(new Date());
    const start = new Date(to + 'T00:00:00Z');
    const month = start.getUTCMonth();
    start.setUTCFullYear(start.getUTCFullYear() - 2);
    if (start.getUTCMonth() !== month) start.setUTCDate(0);
    return { from: start.toISOString().slice(0, 10), to };
  }
  return validDate(query.from) && validDate(query.to) && query.from <= query.to ? { from: query.from, to: query.to } : null;
}

function createApp({ source = createSource(), interval = Number(process.env.REFRESH_INTERVAL_MS) || 10000, now, logger } = {}) {
  interval = Math.max(10000, interval);
  const cache = createSnapshots(source, { interval, now, logger });
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.get(['/','/index.html'], (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'index.html')));
  app.use('/assets', express.static(path.join(__dirname, 'assets'), { index: false }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.get('Origin') === 'null') {
      res.set('Access-Control-Allow-Origin', 'null').vary('Origin');
      res.set('Access-Control-Allow-Headers', 'If-None-Match');
      res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.set('Access-Control-Expose-Headers', 'ETag, X-PDV-State, X-PDV-Checked, X-PDV-Interval, X-PDV-Error, Retry-After');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.get('/api/health', (req, res) => res.json({ service: 'pdv', protocol, status: 'ok' }));

  app.get(['/api/aduanas/status','/api/aduanas/diag'], (req, res) => {
    const range = dateRange(req.query);
    if (!range) return res.status(400).json({ error: 'Fechas inválidas.' });
    const entry = cache.status(req.query.from ? range : null);
    res.json({ protocol, configured: source.configured, connected: Boolean(entry?.snapshot && !entry?.error),
      lastUpdated: entry?.snapshot?.checkedAt || null, count: entry?.snapshot?.count ?? null,
      isRefreshing: Boolean(entry?.pending), range: entry?.range || null, intervalMs: interval,
      error: entry?.error || (source.configured ? null : 'Faltan las variables de acceso a Azure.') });
  });
  app.get('/api/aduanas/ordenes', async (req, res, next) => {
    const range = dateRange(req.query);
    if (!range) return res.status(400).json({ protocol, error: 'Usa from y to en formato AAAA-MM-DD y en orden cronológico.' });
    const entry = cache.read(range);
    if (!entry) return res.set('Retry-After','3').status(503).json({ protocol, error: 'Servicio ocupado con otras ventanas. Se reintentará.' });
    // Una lectura rápida termina en esta petición. Las consultas largas continúan en el servidor.
    if (!entry.snapshot && entry.pending) {
      let timer;
      try { await Promise.race([entry.pending, new Promise(resolve => { timer = setTimeout(resolve, 800); })]); }
      finally { clearTimeout(timer); }
    }
    res.set('X-PDV-Interval', String(interval));
    const snapshot = entry.snapshot;
    if (!snapshot) {
      if (entry.error) return res.status(503).json({ protocol, error: entry.error });
      return res.set('Retry-After', '2').status(202).json({ protocol, state: 'loading' });
    }
    res.set({ ETag: snapshot.etag, 'X-PDV-Checked': snapshot.checkedAt,
      'X-PDV-State': entry.error ? 'stale' : entry.pending ? 'refreshing' : 'ready' });
    if (entry.error) res.set('X-PDV-Error', encodeURIComponent(entry.error));
    // Un ETag manual permite validar datos incluso con Cache-Control: no-cache en el navegador.
    if (req.get('If-None-Match') === snapshot.etag) return res.status(304).end();
    res.type('application/json').vary('Accept-Encoding');
    if (req.acceptsEncodings('gzip')) return res.set('Content-Encoding', 'gzip').end(snapshot.buffer);
    try { await pipeline(Readable.from([snapshot.buffer]), createGunzip(), res); }
    catch (error) { if (!res.destroyed) next(error); }
  });
  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const source = process.env.DEMO_MODE === 'true' ? { configured: true, async *rows(range) { for (const row of require('./test/fixtures').sample()) if (row.fch_registro >= range.from && row.fch_registro <= range.to) yield row; }, async close() {} } : createSource();
  const server = createApp({ source }).listen(port, '0.0.0.0', () => console.log('[PDV] Servicio escuchando en el puerto', port));
  process.on('SIGTERM', () => server.close(() => source.close().finally(() => process.exit())));
}

module.exports = { createApp, dateRange };
