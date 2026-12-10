(function () {
  'use strict';
  const dayMs = 86400000;
  const dateOf = iso => new Date(iso + 'T00:00:00Z');
  const isoOf = d => d.toISOString().slice(0, 10);
  const monthEnd = date => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();

  function shift(iso, months) {
    const date = dateOf(iso);
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + months);
    date.setUTCDate(Math.min(day, monthEnd(date)));
    return isoOf(date);
  }

  function previousRange(from, to, months) {
    const shifted = dateOf(shift(to, months));
    const end = dateOf(to);
    // DATEADD con una columna de fechas extiende la selección de los dos últimos días.
    if (from < to && end.getUTCDate() === monthEnd(end)) shifted.setUTCDate(monthEnd(shifted));
    return { from: shift(from, months), to: isoOf(shifted) };
  }

  const excluded = new Set();
  function visible(name) {
    const key = String(name || '').trim().toUpperCase();
    return Boolean(key && key !== 'SIN GESTOR' && !excluded.has(key));
  }

  function managers(rows) {
    const entries = new Map();
    let pool = 0;
    let countClienteDemo = 0;
    for (const row of rows) {
      const name = row.gestor_pdv || '';
      const key = name.toUpperCase();
      let entry = entries.get(key);
      if (!entry) { entry = { g: name, n: 0, normal: 0, cliente_demo: 0, hasClienteDemo: false }; entries.set(key, entry); }
      if (row.orden_aduana) entry.n++;
      entry.normal += row.pdv;
      if (row.es_cliente_demo_impo) {
        if (!entry.hasClienteDemo) countClienteDemo++;
        entry.hasClienteDemo = true;
        entry.cliente_demo += row.pdv;
        pool += row.pdv;
      }
    }
    return [...entries.values()].filter(entry => visible(entry.g)).map(entry => {
      const share = entry.cliente_demo > 0 ? pool / countClienteDemo : 0;
      const value = Math.max(0, entry.normal - entry.cliente_demo) + share;
      return { g: entry.g, n: entry.n, pdv: value || null };
    });
  }
  function calcSeries(rows, f, daily) {
    const sums = new Map();
    for (const row of rows) sums.set(row.fch_registro, (sums.get(row.fch_registro) || 0) + row.pdv);
    function total(from, to) {
      let value = 0;
      for (let day = +dateOf(from), end = +dateOf(to); day <= end; day += dayMs) value += sums.get(isoOf(new Date(day))) || 0;
      return value;
    }
    const periods = [];
    for (let day = dateOf(f.from); isoOf(day) <= f.to;) {
      const from = isoOf(day);
      if (!daily) day.setUTCDate(monthEnd(day));
      const to = isoOf(day) < f.to ? isoOf(day) : f.to;
      const prev = previousRange(from, to, -12);
      const current = total(from, to), previous = total(prev.from, prev.to);
      periods.push({ key: daily ? from : from.slice(0, 7), current, previous, yoy: previous ? (current - previous) / previous * 100 : 0 });
      day = new Date(+dateOf(to) + dayMs);
    }
    return periods;
  }
  function calendarBuckets(from, to) {
    const months = {}, weeks = {};
    for (let day = +dateOf(from), end = +dateOf(to); day <= end; day += dayMs) {
      const date = new Date(day);
      const iso = isoOf(date);
      months[iso.slice(0,7)] = null;
      const thurs = new Date(day);
      thurs.setUTCDate(thurs.getUTCDate() + 4 - (thurs.getUTCDay() || 7));
      const week = Math.ceil((+thurs - Date.UTC(thurs.getUTCFullYear(),0,1) + dayMs) / (7*dayMs));
      weeks[date.getUTCFullYear() + '-W' + week] = null;
    }
    return { months, weeks };
  }
  const api = { visible, managers, previousRange, shift, calcSeries, calendarBuckets };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.PdvMetrics = api;
})();
