const $ = id => document.getElementById(id);
const MES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const fmtNum = (n, d = 0) => (+n || 0).toLocaleString('es-PE', { minimumFractionDigits: d, maximumFractionDigits: d });
const escHtml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const countOrders = rows => rows.reduce((n, row) => n + (row.orden_aduana ? 1 : 0), 0);
const sumPdv = rows => rows.reduce((acc, o) => acc + (+o.pdv || 0), 0);

const CATALOGO_PRODUCTOS = [
  'CONTENERIZADA',
  'CONTENERIZADA CON ENTIDADES AUTORIZANTES',
  'AEREOS',
  'AEREOS CON ENTIDADES AUTORIZANTES',
  'MARITIMO LCL',
  'MARITIMO LCL CON ENTIDADES AUTORIZANTES',
  'GRANELES LIQUIDOS',
  'GRANELES LIMPIOS',
  'GRANELES FERTILIZANTES',
  'CARGA FRACCIONADA',
  'CONTENEDORES SOBREDIMENSIONADOS',
  'AEREOS TEMPORALES',
  'AGRO',
  'AEREOS AGRO',
  'CONGELADOS',
  'OTROS',
  'MARITIMOS TEMPORALES',
  'MARITIMOS MULTICONTENEDORES'
];

// Medida DAX exacta: Meta Tipo Producto (activa cuando SEDE = "CENTRO" && TIPO REGIMEN = "EXPO")
const META_TIPO_PRODUCTO_EXPO_CENTRO = {
  'AEREOS': 8.8,
  'AEREOS TEMPORALES': 16.8,
  'AGRO': 35.2,
  'AEREOS AGRO': 23.2,
  'CONGELADOS': 25.6,
  'OTROS': 33.6,
  'MARITIMOS TEMPORALES': 30.4,
  'MARITIMOS MULTICONTENEDORES': 37.6
};



function getMetaTipoProducto(sede, tipoRegimen, tipoProducto) {
  const prod = String(tipoProducto || '').toUpperCase().trim();
  if (sede === 'CENTRO' && tipoRegimen === 'EXPO') {
    return Object.prototype.hasOwnProperty.call(META_TIPO_PRODUCTO_EXPO_CENTRO, prod)
      ? META_TIPO_PRODUCTO_EXPO_CENTRO[prod]
      : null;
  }
  return null;
}

let ALL = [];
let SEL_GESTOR = 'TODOS';
let SEL_PERIODO = null;
let CHARTS = {};
let CUR_ROWS = [];
let ORDER_PAGE = 0;
const ORDER_PAGE_SIZE = 100;
let CHART_GRANULARITY = 'AUTO';
let retryHandle;
let prevSnapshotMap = new Map();
let snapshotInitialized = false;
let unreadFeed = 0;
let boundApiUrl = '';
let sourceRows = [];
let loadedKey = '';
let revision = '';
let checkedAt = '';
let generation = 0;
let activeRequest = null;
let intervalMs = 10000;
let requestKey = '';

function toIsoDateLocal(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDateByYears(isoStr, deltaYears) {
  const m = String(isoStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoStr;
  const y = Number(m[1]) + deltaYears;
  const mo = Number(m[2]);
  let d = Number(m[3]);
  const maxDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > maxDay) d = maxDay;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function formatShortDate(isoStr) {
  const m = String(isoStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoStr;
  return `${m[3]} ${MES[Number(m[2]) - 1]} ${m[1]}`;
}

function daysBetweenIso(fromIso, toIso) {
  const a = new Date(fromIso + 'T00:00:00Z');
  const b = new Date(toIso + 'T00:00:00Z');
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

function setQuickRange(presetKey) {
  const maxIso = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' }).format(new Date());
  const refParts = maxIso.split('-').map(Number);
  const y = refParts[0] || new Date().getFullYear();
  const m = refParts[1] || (new Date().getMonth() + 1);
  const d = refParts[2] || new Date().getDate();

  let fromIso = maxIso;
  let toIso = maxIso;

  if (presetKey === 'CONTROL') {
    fromIso = '2025-11-30'; toIso = '2026-11-30';
  } else if (presetKey === 'TODAY') {
    fromIso = maxIso;
    toIso = maxIso;
  } else if (presetKey === 'D1_5') {
    fromIso = `${y}-${String(m).padStart(2, '0')}-01`;
    toIso = `${y}-${String(m).padStart(2, '0')}-05`;
  } else if (presetKey === 'MTD') {
    fromIso = `${y}-${String(m).padStart(2, '0')}-01`;
    toIso = maxIso;
  } else if (presetKey === 'LAST30') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() - 29);
    fromIso = dt.toISOString().slice(0, 10);
    toIso = maxIso;
  } else if (presetKey === 'LAST6M') {
    const dt = new Date(Date.UTC(y, m - 6, 1));
    fromIso = dt.toISOString().slice(0, 10);
    toIso = maxIso;
  } else if (presetKey === 'LAST12M') {
    fromIso = shiftDateByYears(maxIso, -1);
    toIso = maxIso;
  } else if (presetKey === 'YTD') {
    fromIso = `${y}-01-01`;
    toIso = maxIso;
  }

  $('fFrom').value = fromIso;
  $('fTo').value = toIso;
  document.querySelectorAll('[data-range]').forEach(b => b.classList.toggle('active', b.dataset.range === presetKey));
  onDateRangeChanged();
}

function endpoint(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Ingresa el enlace HTTP o HTTPS del servicio PDV.');
  if (url.pathname !== '/' && url.pathname.replace(/\/$/, '') !== '/api/aduanas/ordenes') throw new Error('Pega el enlace principal de Render o la ruta /api/aduanas/ordenes.');
  return url.origin + '/api/aduanas/ordenes';
}
function storedEndpoint() {
  try { const saved = localStorage.getItem('demo_pdv_v62_endpoint'); return saved ? endpoint(saved) : ''; } catch { return ''; }
}
function remember(url) {
  try { localStorage.setItem('demo_pdv_v62_endpoint', url); } catch {}
}

function setConnState(state, text) {
  $('connLed').className = 'led ' + state;
  $('connTxt').textContent = text;
}

function setBannerError(msg) {
  const el = $('errBanner');
  if (!msg) {
    el.className = 'dismiss-banner';
    $('errBannerTxt').textContent = '';
    return;
  }
  $('errBannerTxt').textContent = msg;
  el.className = 'dismiss-banner on';
}

function emitLiveAlert({ title, detail }) {
  const ts = new Date().toLocaleTimeString('es-PE', { hour12: false });
  const toast = document.createElement('div');
  toast.className = 'toast-box';
  toast.innerHTML = `<div class="toast-top"><span>${escHtml(title)}</span><span class="mono" style="font-size:10px;color:var(--demo-coral)">${ts}</span></div><div class="toast-msg">${escHtml(detail)}</div>`;
  $('toastHost').appendChild(toast);
  while ($('toastHost').children.length > 3) $('toastHost').removeChild($('toastHost').firstChild);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.25s ease';
    setTimeout(() => toast.remove(), 260);
  }, 5000);

  const list = $('liveFeedList');
  if (list.children.length === 1 && list.children[0].textContent.includes('Monitoreando')) list.innerHTML = '';
  const row = document.createElement('div');
  row.className = 'feed-row';
  row.innerHTML = `<div style="display:flex;justify-content:space-between;font-weight:700;color:#fff"><span>${escHtml(title)}</span><span class="mono" style="font-size:10px;color:var(--demo-coral)">${ts}</span></div><div style="color:var(--tx-sec);margin-top:3px">${escHtml(detail)}</div>`;
  list.prepend(row);
  while (list.children.length > 35) list.removeChild(list.lastChild);

  if (!$('liveFeedDrawer').classList.contains('open')) {
    unreadFeed += 1;
    $('liveBadge').textContent = unreadFeed > 99 ? '99+' : String(unreadFeed);
  }
}

function processDeltaNotifications(orders) {
  const nextMap = new Map();
  for (const o of orders) nextMap.set(o.orden_aduana, o);

  if (!snapshotInitialized) {
    prevSnapshotMap = nextMap;
    snapshotInitialized = true;
    emitLiveAlert({
      title: 'Synapse Conectado en Vivo',
      detail: `${fmtNum(orders.length)} órdenes cargadas · ${fmtNum(sumPdv(orders), 1)} PDV en caché.`
    });
    return;
  }

  let added = 0;
  let updated = 0;
  for (const [k, o] of nextMap.entries()) {
    if (!prevSnapshotMap.has(k)) added += 1;
    else {
      const p = prevSnapshotMap.get(k);
      if (p.estado_orden !== o.estado_orden || p.canal !== o.canal || p.gestor_pdv !== o.gestor_pdv || p.pdv !== o.pdv) {
        updated += 1;
      }
    }
  }
  prevSnapshotMap = nextMap;

  if (added > 0) emitLiveAlert({ title: `+${fmtNum(added)} Nueva(s) Orden(es)`, detail: 'Nuevos registros incorporados desde Azure Synapse.' });
  if (updated > 0) emitLiveAlert({ title: `${fmtNum(updated)} Orden(es) Actualizada(s)`, detail: 'Cambios detectados en estado, canal, gestor o puntaje PDV.' });
}



function getScopedMetric(rows) {
  const visible = SEL_GESTOR === 'TODOS' ? rows : rows.filter(o => o.gestor_pdv === SEL_GESTOR);
  return { pdv: sumPdv(visible), n: countOrders(visible) };
}

function inSelectedPeriod(row) {
  if (!SEL_PERIODO) return true;
  return SEL_PERIODO.length === 7 ? row.periodo_mes === SEL_PERIODO : row.fch_registro === SEL_PERIODO;
}

function setSelectedPeriod(periodKey) {
  SEL_PERIODO = SEL_PERIODO === periodKey ? null : periodKey;
  ORDER_PAGE = 0;
  const clear = $('btnClearMonth');
  if (clear) clear.classList.toggle('on', Boolean(SEL_PERIODO));
  renderOrderTable();
}

const calcMedian = arr => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  if (s[m] == null) return null;
  return s.length % 2 ? s[m] : ((s[m - 1] || 0) + s[m]) / 2;
};

const calcDeltaPct = (curr, prev) => {
  if (!prev) return ['YoY 0.0%', 'neu'];
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  return ['YoY ' + (pct >= 0 ? '+' : '') + fmtNum(pct, 1) + '%', pct >= 0 ? '' : 'neg'];
};

const paintDelta = (id, curr, prev) => {
  const [txt, cls] = calcDeltaPct(curr, prev);
  $(id).textContent = txt;
  $(id).className = 'delta-tag ' + cls;
};

const paintBar = (id, pct) => {
  $(id).style.width = Math.max(0, Math.min(100, pct)) + '%';
};

function matchesNonDateDims(o, fVal) {
  return (fVal.prod === 'TODOS' || o.tipo_producto === fVal.prod)
    && (fVal.sede === 'TODOS' || o.sede === fVal.sede)
    && (fVal.reg === 'TODOS' || o.tipo_regimen === fVal.reg)
    && (fVal.regCode === 'TODOS' || o.reg === fVal.regCode);
}

function inDateRange(o, fromIso, toIso) {
  if (!o.fch_registro) return false;
  if (fromIso && o.fch_registro < fromIso) return false;
  if (toIso && o.fch_registro > toIso) return false;
  return true;
}

const readFilters = () => {
  let from = $('fFrom').value;
  let to = $('fTo').value;
  if (from && to && from > to) {
    const tmp = from;
    from = to;
    to = tmp;
    $('fFrom').value = from;
    $('fTo').value = to;
  }
  return {
    from,
    to,
    yoyFrom: from && to ? PdvMetrics.previousRange(from, to, -12).from : '',
    yoyTo: from && to ? PdvMetrics.previousRange(from, to, -12).to : '',
    regCode: $('fRegCode').value,
    prod: $('fProd').value,
    sede: $('fSede').value,
    reg: $('fReg').value
  };
};

function onDateRangeChanged() {
  SEL_PERIODO = null;
  ORDER_PAGE = 0;
  syncData();
}

function renderCorridors(baseRows, fVal) {
  const items = [
    { key: 'CENTRO', label: 'Corredor Centro', desc: '00 - Callao · Hub Marítimo/Aéreo' },
    { key: 'NORTE', label: 'Corredor Norte', desc: 'Paita/Piura · Trujillo' },
    { key: 'SUR', label: 'Corredor Sur', desc: 'Tacna · Arequipa · Ilo · Pisco · MDD' },
    { key: 'TODOS', label: 'Red Nacional DEMO', desc: 'Consolidado Centro + Norte + Sur' }
  ];

  $('corridorTag').textContent = fVal.sede === 'TODOS'
    ? 'Rango activo · Clic en sede para filtrar'
    : `Sede activa: ${fVal.sede}`;

  $('corridorGrid').innerHTML = items.map(it => {
    const sub = it.key === 'TODOS' ? baseRows : baseRows.filter(o => o.sede === it.key);
    const pdvVal = sumPdv(sub);
    const impoN = sub.filter(o => o.tipo_regimen === 'IMPO').length;
    const expoN = sub.length - impoN;
    return `<div class="corridor-box ${fVal.sede === it.key ? 'active' : ''}" data-sede="${it.key}">
      <div class="corridor-hd"><span>${it.label}</span><span class="mono">${fmtNum(sub.length)} órd.</span></div>
      <div class="corridor-val mono">${fmtNum(pdvVal, 1)} <span style="font-size:11px;color:var(--demo-coral)">PDV</span></div>
      <div class="corridor-sub">${it.desc} · ${fmtNum(impoN)} IMPO / ${fmtNum(expoN)} EXPO</div>
    </div>`;
  }).join('');
}

function buildRangeYoySeries(fVal, granMode) {
  const useDaily = granMode === 'DAY' || (granMode === 'AUTO' && daysBetweenIso(fVal.from, fVal.to) <= 45);
  const rows = ALL.filter(o => matchesNonDateDims(o, fVal) && (SEL_GESTOR === 'TODOS' || o.gestor_pdv === SEL_GESTOR));
  const periods = PdvMetrics.calcSeries(rows, fVal, useDaily);
  return { useDaily, labels: periods.map(p => formatPeriodKey(p.key)), periodKeys: periods.map(p => p.key),
    currSeries: periods.map(p => p.current), prevSeries: periods.map(p => p.previous), yoyPctSeries: periods.map(p => +p.yoy.toFixed(2)) };
}

function renderTiles(byProd) {
  const root = $('productTiles');
  const colors = ['#602080', '#9a3895', '#5f4c9e', '#99435c', '#74424c'];
  const tiles = Object.entries(byProd).filter(([p,v]) => p !== 'SIN TIPO' && v > 0)
    .sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0,5);
  root.replaceChildren();
  const sum = group => group.reduce((n,x) => n + x.value, 0);
  function draw(parent, group, level) {
    if (group.length === 1) {
      const { name, value, color } = group[0];
      const button = document.createElement('button');
      button.className = 'product-tile'; button.style.background = color; button.style.flex = '1 1 0';
      button.setAttribute('aria-pressed', String($('fProd').value === name));
      button.title = name + ' · ' + fmtNum(value, 2) + ' PDV';
      button.innerHTML = '<strong>' + escHtml(name) + '</strong><span>' + fmtNum(value, 1) + ' PDV</span>';
      button.onclick = () => { $('fProd').value = $('fProd').value === name ? 'TODOS' : name; applyAll(); };
      parent.append(button); return;
    }
    const total = sum(group);
    let split = 1;
    while (split < group.length - 1 && Math.abs(total / 2 - sum(group.slice(0, split + 1))) < Math.abs(total / 2 - sum(group.slice(0, split)))) split++;
    parent.style.flexDirection = level % 2 ? 'row' : 'column';
    for (const part of [group.slice(0,split), group.slice(split)]) {
      const box = document.createElement('div'); box.className = 'tile-split'; box.style.flex = sum(part) + ' 1 0';
      parent.append(box); draw(box, part, level + 1);
    }
  }
  if (tiles.length) draw(root, tiles.map(([name,value], i) => ({ name,value,color:colors[i] })), 0);
  else root.textContent = 'Sin productos con PDV en la selección.';
}

function renderProductTable(rows, totalPdv, fVal) {
  const map = Object.create(null);
  for (const pName of CATALOGO_PRODUCTOS) {
    map[pName] = { prod: pName, ord: 0, pdv: 0 };
  }
  for (const o of rows) {
    const pk = o.tipo_producto || 'SIN TIPO';
    const item = map[pk] || (map[pk] = { prod: pk, ord: 0, pdv: 0 });
    if (o.orden_aduana) item.ord += 1;
    item.pdv += (+o.pdv || 0);
    if (!item.sedes) { item.sedes = new Set(); item.regimenes = new Set(); }
    item.sedes.add(o.sede); item.regimenes.add(o.tipo_regimen);
  }

  const list = Object.values(map).sort((a, b) => (b.pdv - a.pdv) || (b.ord - a.ord) || a.prod.localeCompare(b.prod));
  $('prodFilterTag').textContent = fVal.prod === 'TODOS' ? 'Clic en fila para filtrar' : `Filtro: ${fVal.prod}`;

  $('prodTbody').innerHTML = list.map(x => {
    const share = totalPdv > 0 ? (x.pdv / totalPdv) * 100 : 0;
    const avgOrd = x.ord > 0 ? x.pdv / x.ord : 0;
    const exactMeta = getMetaTipoProducto(x.sedes?.size === 1 ? [...x.sedes][0] : null, x.regimenes?.size === 1 ? [...x.regimenes][0] : null, x.prod);

    let metaCell = '<span style="color:var(--tx-dim)">—</span>';
    if (exactMeta !== null) {
      const ok = x.ord > 0 && avgOrd >= exactMeta;
      metaCell = `<span class="${ok ? 'meta-badge-ok' : 'meta-badge-low'} mono">${fmtNum(exactMeta, 1)}</span>`;
    }

    const isSelected = fVal.prod === x.prod;
    return `<tr class="clickable-row ${isSelected ? 'row-selected' : ''}" data-prod="${escHtml(x.prod)}" style="${x.ord === 0 ? 'opacity:0.55' : ''}">
      <td title="${escHtml(x.prod)}"><strong>${escHtml(x.prod)}</strong></td>
      <td class="num-right mono">${fmtNum(x.ord)}</td>
      <td class="num-right mono" style="color:var(--demo-coral)">${fmtNum(x.pdv, 2)}</td>
      <td class="num-right mono">${fmtNum(share, 1)}%</td>
      <td class="num-right mono">${fmtNum(avgOrd, 2)}</td>
      <td class="num-right">${metaCell}</td>
    </tr>`;
  }).join('');
}

function renderClientMatrix(rows, totalPdv) {
  const byClient = Object.create(null);
  for (const o of rows) {
    const c = o.cliente || 'SIN CLIENTE';
    const item = byClient[c] || (byClient[c] = { c, ord: 0, cd: 0, teus: 0, cons: 0, pdv: 0 });
    if (o.orden_aduana) item.ord += 1;
    if (String(o.orden_con_transporte || '').trim() !== '') item.cd += 1;
    item.teus += (+o.teus || 0);
    item.cons += (+o.consultas_tecnicas || 0);
    item.pdv += (+o.pdv || 0);
  }
  const ranked = Object.values(byClient).sort((a, b) => b.pdv - a.pdv);
  $('clientCountBadge').textContent = `${fmtNum(ranked.length)} clientes`;

  $('clientTbody').innerHTML = ranked.map(x => `
    <tr>
      <td title="${escHtml(x.c)}">${escHtml(x.c)}</td>
      <td class="num-right mono">${fmtNum(x.ord)}</td>
      <td class="num-right mono">${fmtNum(x.cd)}</td>
      <td class="num-right mono">${fmtNum(x.teus, 1)}</td>
      <td class="num-right mono">${fmtNum(x.cons)}</td>
      <td class="num-right mono" style="color:var(--demo-coral)">${fmtNum(x.pdv, 2)}</td>
      <td class="num-right mono">${fmtNum(totalPdv ? (x.pdv / totalPdv) * 100 : 0, 1)}%</td>
    </tr>
  `).join('') || '<tr><td colspan="7" style="color:var(--tx-sec)">Sin registros para el rango seleccionado.</td></tr>';
}

function renderManagerChart(key, id, managers, measure, color, unit) {
  const isPdv = measure === 'pdv';
  const max = (isPdv ? managers[0]?.pdv : managers[0]?.n) || 1;
  $(id).innerHTML = managers.map((manager, i) => {
    const value = isPdv ? manager.pdv : manager.n;
    const delta = manager.previous ? (manager.pdv - manager.previous) / manager.previous * 100 : 0;
    const secondary = isPdv ? 'MoM ' + fmtNum(delta, 1) + '%' : fmtNum(manager.pdv || 0, 1) + ' PDV';
    return '<button class="manager-row" data-manager="' + escHtml(manager.g) + '" aria-pressed="' + (SEL_GESTOR === manager.g) +
      '"><span>' + (i+1) + '. ' + escHtml(manager.g) + '</span><span><i class="bar" style="width:' + (100*value/max) +
      '%;background:' + color + '"></i></span><b>' + fmtNum(value, isPdv ? 1 : 0) + ' ' + unit + '<br><small>' + secondary + '</small></b></button>';
  }).join('') || '<div class="empty-note">' + (isPdv ? 'Sin gestores con más de 100 PDV en este rango.' : 'Sin órdenes en este rango.') + '</div>';
  $(id).onclick = e => {
    const name = e.target.closest('[data-manager]')?.dataset.manager;
    if (!name) return;
    SEL_GESTOR = SEL_GESTOR === name ? 'TODOS' : name; $('fGest').value = SEL_GESTOR; ORDER_PAGE = 0; applyAll();
  };
}

function formatPeriodKey(key) {
  if (!key) return 'Todo el rango';
  const year = key.slice(0, 4);
  const month = Number(key.slice(5, 7)) - 1;
  if (key.length === 7) return `${MES[month]} ${year}`;
  return `${key.slice(8, 10)} ${MES[month]} ${year}`;
}

function applyAll() {
  if (!loadedKey || loadedKey !== requestKey) return;
  const fVal = readFilters();
  $('yoyRangeBadge').textContent = `Registro: ${formatShortDate(fVal.from)} → ${formatShortDate(fVal.to)}  |  YoY: ${formatShortDate(fVal.yoyFrom)} → ${formatShortDate(fVal.yoyTo)}`;

  const poolCurr = ALL.filter(o => inDateRange(o, fVal.from, fVal.to) && matchesNonDateDims(o, fVal));
  const poolPrev = ALL.filter(o => inDateRange(o, fVal.yoyFrom, fVal.yoyTo) && matchesNonDateDims(o, fVal));
  const byGestor = o => SEL_GESTOR === 'TODOS' || o.gestor_pdv === SEL_GESTOR;
  CUR_ROWS = poolCurr.filter(byGestor);

  const scCurr = getScopedMetric(poolCurr);
  const scPrev = getScopedMetric(poolPrev);
  const managerRows = sourceRows.filter(o => matchesNonDateDims(o, fVal));
  const priorMonth = PdvMetrics.previousRange(fVal.from, fVal.to, -1);
  const priorManagers = new Map(PdvMetrics.managers(managerRows.filter(o => inDateRange(o, priorMonth.from, priorMonth.to))).map(m => [m.g, m.pdv]));
  const allManagers = PdvMetrics.managers(managerRows.filter(o => inDateRange(o, fVal.from, fVal.to)))
    .map(m => ({ ...m, previous: priorManagers.get(m.g) || 0 })).sort((a,b) => b.pdv - a.pdv || a.g.localeCompare(b.g));
  const visibleManagers = SEL_GESTOR === 'TODOS' ? allManagers : allManagers.filter(x => x.g === SEL_GESTOR);
  const activeManagerCount = visibleManagers.length;
  const acumPdv = scCurr.pdv;
  const evalOrders = scCurr.n;
  const impoRows = CUR_ROWS.filter(o => o.tipo_regimen === 'IMPO');
  const impoCount = countOrders(impoRows);
  const expoCount = evalOrders - impoCount;
  const cdCount = CUR_ROWS.filter(o => String(o.orden_con_transporte || '').trim() !== '').length;
  const metaMensual = (expoCount > 0 && impoCount === 0) ? 6500 : (impoCount > 0 && expoCount === 0) ? 8600 : 15100;

  const calendar = PdvMetrics.calendarBuckets(fVal.from, fVal.to);
  const byMonth = calendar.months, byWeek = calendar.weeks;
  CUR_ROWS.forEach(o => {
    byMonth[o.periodo_mes] = (byMonth[o.periodo_mes] || 0) + (+o.pdv || 0);
    const wk = `${o.anio}-W${o.semana}`;
    byWeek[wk] = (byWeek[wk] || 0) + (+o.pdv || 0);
  });
  const medMensual = calcMedian(Object.values(byMonth));
  const medSemanal = calcMedian(Object.values(byWeek));

  const byProd = Object.create(null);
  CUR_ROWS.forEach(o => {
    const pk = o.tipo_producto || 'SIN TIPO';
    byProd[pk] = (byProd[pk] || 0) + (+o.pdv || 0);
  });
  renderTiles(byProd);
  const topProd = Object.entries(byProd).filter(([p,v]) => p !== 'SIN TIPO' && v > 0).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
  const activeProdForMeta = topProd[0];
  const topRows = CUR_ROWS.filter(o => o.tipo_producto === activeProdForMeta);
  const sole = (rows, key) => rows.length && rows.every(o => o[key] === rows[0][key]) ? rows[0][key] : null;
  const metaProdVal = getMetaTipoProducto(sole(topRows,'sede'), sole(topRows,'tipo_regimen'), activeProdForMeta);
  const avgPdv = evalOrders > 0 ? acumPdv / evalOrders : 0;
  const totalCurPdv = sumPdv(CUR_ROWS);
  const top5Pdv = visibleManagers.slice(0, 5).reduce((sum, manager) => sum + manager.pdv, 0);
  const distributed = visibleManagers.reduce((acc,m) => acc + (m.pdv || 0), 0);
  const top5Share = distributed > 0 ? (top5Pdv / distributed) * 100 : 0;

  $('k1').textContent = fmtNum(acumPdv, 2);
  paintDelta('y1', acumPdv, scPrev.pdv);
  $('m1').textContent = `Meta mensual: ${fmtNum(metaMensual, 0)}`;
  paintBar('b1', metaMensual ? (acumPdv / metaMensual) * 100 : 0);

  $('k2').textContent = fmtNum(activeManagerCount);
  $('s2').textContent = SEL_GESTOR === 'TODOS' ? 'en los filtros activos' : 'gestor seleccionado';
  $('m2').textContent = activeManagerCount ? fmtNum(evalOrders / activeManagerCount, 1) + ' órdenes/gestor' : '—';
  paintBar('b2', allManagers.length ? (activeManagerCount / allManagers.length) * 100 : 0);

  $('k3').textContent = fmtNum(evalOrders);
  paintDelta('y3', evalOrders, scPrev.n);
  $('s3').textContent = `${fmtNum(impoCount)} IMPO · ${fmtNum(expoCount)} EXPO`;
  paintBar('b3', evalOrders ? (impoCount / evalOrders) * 100 : 0);

  $('k4').textContent = fmtNum(avgPdv, 2);
  $('s4').textContent = `${fmtNum(cdCount)} órdenes CD`;
  $('m4').textContent = 'PDV / órdenes evaluadas';
  paintBar('b4', Math.min(100, (avgPdv / 50) * 100));

  $('k5').textContent = medMensual == null ? '—' : fmtNum(medMensual, 1);
  $('s5').textContent = `Semanal (ISO) · ${medSemanal == null ? '—' : fmtNum(medSemanal, 1)}`;
  $('m5').textContent = `${Object.keys(byMonth).length} meses del rango`;
  paintBar('b5', metaMensual ? (medMensual / metaMensual) * 100 : 0);

  $('k6').textContent = activeProdForMeta;
  $('s6').textContent = `${fmtNum(topProd[1], 0)} PDV (${fmtNum(totalCurPdv ? (topProd[1] / totalCurPdv) * 100 : 0, 1)}%)`;
  $('m6').textContent = metaProdVal !== null ? `Meta DAX: ${fmtNum(metaProdVal, 1)}` : 'Meta DAX: —';
  paintBar('b6', totalCurPdv ? (topProd[1] / totalCurPdv) * 100 : 0);

  $('k7').textContent = fmtNum(cdCount);
  $('s7').textContent = `${fmtNum(evalOrders ? (cdCount / evalOrders) * 100 : 0, 1)}% de órdenes evaluadas`;
  $('m7').textContent = 'COUNT del campo CD';
  paintBar('b7', evalOrders ? (cdCount / evalOrders) * 100 : 0);

  $('k8').textContent = `${fmtNum(top5Share, 1)}%`;
  $('s8').textContent = 'del PDV distribuido a gestores';
  $('m8').textContent = `${fmtNum(Math.min(5, visibleManagers.length))} gestores con mayor PDV`;
  paintBar('b8', top5Share);

  const sur = CUR_ROWS.filter(o => o.sede === 'SUR');
  const rated = sur.filter(o => o.puntaje_sur != null).length;
  $('coverage').textContent = sur.length ? fmtNum(100 * rated / sur.length, 1) + '%' : '—';
  $('coverageInfo').textContent = sur.length ? fmtNum(sur.length - rated) + ' de ' + fmtNum(sur.length) + ' filas SUR sin tarifa' : 'Sin operaciones SUR en la selección';
  const withConsult = new Set(CUR_ROWS.filter(o => o.consultas_tecnicas > 0 && o.orden_aduana).map(o => o.orden_aduana));
  $('consulted').textContent = fmtNum(withConsult.size);
  $('consultedInfo').textContent = 'Órdenes distintas · ' + fmtNum(CUR_ROWS.reduce((n,o) => n + o.puntos_consultas_pdv, 0), 1) + ' PDV por consultas en Centro';
  renderCorridors(CUR_ROWS, fVal);

  const series = buildRangeYoySeries(fVal, CHART_GRANULARITY);
  $('yTag').textContent = `${formatShortDate(fVal.from)} al ${formatShortDate(fVal.to)} (${series.useDaily ? 'Diario' : 'Mensual'})`;
  $('umbralBadge').textContent = `Umbral mínimo mensual: ${fmtNum(metaMensual)} PDV`;
  const targetPerManager = activeManagerCount ? metaMensual / 30 * (daysBetweenIso(fVal.from, fVal.to) + 1) / activeManagerCount : null;
  $('gestorMetaTag').textContent = targetPerManager == null ? 'Sin gestores' : 'Meta por gestor · ' + fmtNum(targetPerManager, 1) + ' PDV';
  const selectedPeriodLabel = SEL_PERIODO ? `Fecha: ${formatPeriodKey(SEL_PERIODO)}` : '';
  $('btnClearMonth').textContent = selectedPeriodLabel ? `${selectedPeriodLabel} · quitar` : 'Quitar filtro de fecha';
  $('btnClearMonth').classList.toggle('on', Boolean(SEL_PERIODO));
  const detailBadge = $('detailMonthBadge');
  if (detailBadge) detailBadge.textContent = selectedPeriodLabel || 'Todo el rango';

  $('periodPick').innerHTML = '<option value="">Todo el rango</option>' + series.periodKeys.map(k => '<option value="' + k + '">' + formatPeriodKey(k) + '</option>').join('');
  $('periodPick').value = SEL_PERIODO || '';
  const currentColors = series.periodKeys.map(key => key === SEL_PERIODO ? '#f85a5a' : '#8553b9');
  const datasets = [
    {
      label: 'PDV Acumulado',
      data: series.currSeries,
      backgroundColor: currentColors,
      borderColor: series.periodKeys.map(key => key === SEL_PERIODO ? '#ffd0d2' : '#f85a5a'),
      borderWidth: 1.5,
      yAxisID: 'y',
      order: 3
    },
    {
      label: 'PDV Año Anterior (mismo rango)',
      hidden: true,
      data: series.prevSeries,
      backgroundColor: 'rgba(167, 139, 250, 0.25)',
      borderColor: '#a78bfa',
      borderWidth: 1,
      yAxisID: 'y',
      order: 4
    },
    {
      type: 'line',
      label: 'PDV YoY %',
      data: series.yoyPctSeries,
      borderColor: '#f85a5a',
      backgroundColor: '#f85a5a',
      borderWidth: 2.5,
      pointRadius: 4,
      tension: 0.25,
      yAxisID: 'y1',
      order: 1
    }
  ];
  if (!series.useDaily) {
    datasets.push({
      type: 'line',
      label: `Umbral mínimo mensual (${fmtNum(metaMensual)})`,
      data: series.labels.map(() => metaMensual),
      borderColor: '#fda4af',
      borderDash: [6, 5],
      borderWidth: 1.5,
      pointRadius: 0,
      yAxisID: 'y',
      order: 2
    });
  }
  updateChart('yoy', {
    type: 'bar',
    data: { labels: series.labels, datasets },
    options: {
      scales: {
        y: { position: 'left', beginAtZero: true },
        y1: { position: 'right', grid: { drawOnChartArea: false }, ticks: { callback: v => v + '%' } }
      },
      onClick(event, elements, chart) {
        const point = elements[0] || chart.getElementsAtEventForMode(event, 'nearest', { intersect: false }, true)[0];
        if (!point) return;
        const periodKey = series.periodKeys[point.index];
        if (!periodKey) return;
        setSelectedPeriod(periodKey);
        applyAll();
      }
    }
  }, 'cYoy');

  renderProductTable(CUR_ROWS, totalCurPdv, fVal);
  renderClientMatrix(CUR_ROWS, totalCurPdv);
  renderManagerChart('gestPdv', 'cGestPdv', visibleManagers.filter(m => m.pdv > 100), 'pdv', '#5a18a1', 'PDV');
  const orderManagers = [...visibleManagers].sort((a, b) => b.n - a.n || a.g.localeCompare(b.g));
  renderManagerChart('gestOrders', 'cGestOrders', orderManagers, 'orders', '#a78bfa', 'Órdenes');
  renderOrderTable();
}

function updateChart(key, cfg, canvasId) {
  cfg.options = Object.assign({
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10, color: '#fff8f9' } } }
  }, cfg.options || {});

  if (CHARTS[key]) {
    CHARTS[key].data = cfg.data;
    CHARTS[key].options = cfg.options;
    CHARTS[key].update();
  } else {
    CHARTS[key] = new Chart($(canvasId), cfg);
  }
}

function renderOrderTable() {
  const q = $('qSearch').value.trim().toLowerCase();
  const rows = CUR_ROWS
    .filter(o => inSelectedPeriod(o))
    .filter(o => !q || [o.orden_aduana, o.cliente, o.gestor_pdv, o.tipo_producto, o.sede, o.canal]
      .some(v => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => b.fch_registro.localeCompare(a.fch_registro) || b.pdv - a.pdv);

  const pageCount = Math.max(1, Math.ceil(rows.length / ORDER_PAGE_SIZE));
  ORDER_PAGE = Math.max(0, Math.min(ORDER_PAGE, pageCount - 1));
  const start = ORDER_PAGE * ORDER_PAGE_SIZE;
  const pageRows = rows.slice(start, start + ORDER_PAGE_SIZE);
  $('rowCountBadge').textContent = fmtNum(rows.length);
  $('orderPageInfo').textContent = rows.length ? `Filas ${fmtNum(start + 1)}–${fmtNum(Math.min(start + ORDER_PAGE_SIZE, rows.length))} de ${fmtNum(rows.length)}` : 'Sin filas';
  $('btnPrevOrders').disabled = ORDER_PAGE === 0;
  $('btnNextOrders').disabled = ORDER_PAGE >= pageCount - 1;
  $('orderTbody').innerHTML = pageRows.map(o => `
    <tr>
      <td class="mono">${escHtml(o.orden_aduana)}</td>
      <td class="mono">${escHtml(o.fch_registro)}</td>
      <td>${escHtml(o.gestor_pdv)}</td>
      <td title="${escHtml(o.cliente)}">${o.es_cliente_demo_impo ? '<span class="cliente_demo-mark">★</span> ' : ''}${escHtml(o.cliente)}</td>
      <td>${escHtml(o.sede)}</td>
      <td><span class="pill-reg ${escHtml(o.tipo_regimen)}">${escHtml(o.tipo_regimen)}</span></td>
      <td title="${escHtml(o.tipo_producto)}">${escHtml(o.tipo_producto)}</td>
      <td>${escHtml(o.canal || '—')}</td>
      <td class="mono">${fmtNum(o.cantidad_pdv, 2)} × ${o.tarifa_pdv == null ? '—' : fmtNum(o.tarifa_pdv, 2)}${o.extra_transporte_pdv ? ' + ' + fmtNum(o.extra_transporte_pdv, 1) : ''}${o.puntos_consultas_pdv ? ' + ' + fmtNum(o.puntos_consultas_pdv, 1) : ''}</td>
      <td class="num-right mono" style="color:var(--demo-coral)">${fmtNum(o.pdv, 2)}</td>
    </tr>
  `).join('');
  renderOrderTable.rows = rows;
}

function exportCsv() {
  const cols = ['orden_aduana','fch_registro','gestor_pdv','cliente','sede','reg','tipo_regimen','tipo_producto','canal','orden_con_transporte','teus','consultas_tecnicas','cantidad_pdv','tarifa_pdv','extra_transporte_pdv','puntos_consultas_pdv','pdv','es_cliente_demo_impo'];
  const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const lines = [cols.join(',')].concat((renderOrderTable.rows || []).map(o => cols.map(c => csvCell(o[c])).join(',')));
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `demo_pdv_${$('fFrom').value}_a_${$('fTo').value}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function fillSelect(id, pairs, allLabel) {
  const sel = $(id);
  const prev = sel.value;
  sel.innerHTML = `<option value="TODOS">${allLabel}</option>` + pairs.map(p => `<option value="${escHtml(p[0])}">${escHtml(p[1])}</option>`).join('');
  if ([...sel.options].some(opt => opt.value === prev)) sel.value = prev;
}

function populateSelectors() {
  fillSelect('fRegCode', [...new Set(ALL.map(o => o.reg).filter(Boolean))].sort().map(x => [x,x]), 'Todos');
  const allProducts = [...new Set([...CATALOGO_PRODUCTOS, ...ALL.map(o => o.tipo_producto).filter(Boolean)])].sort();
  fillSelect('fProd', allProducts.map(x => [x, x]), 'Todos');
  fillSelect('fGest', [...new Set(ALL.map(o => o.gestor_pdv).filter(Boolean))].sort().map(x => [x, x]), 'Todos');
  $('fGest').value = SEL_GESTOR;

  if (!$('fGest').value) { SEL_GESTOR = 'TODOS'; $('fGest').value = 'TODOS'; }
}

function resetView() {
  loadedKey = ''; revision = ''; checkedAt = ''; ALL = []; CUR_ROWS = []; sourceRows = [];
  renderOrderTable.rows = []; snapshotInitialized = false; prevSnapshotMap.clear();
  $('dashboard').setAttribute('aria-busy', 'true'); $('btnCsv').disabled = true;
  for (const node of document.querySelectorAll('.kpi-num,.kpi-meta span,#clientCountBadge,#rowCountBadge,#detailMonthBadge,#orderPageInfo')) node.textContent = '—';
  for (const node of document.querySelectorAll('.seg-bar i')) node.style.width = '0';
  for (const id of ['orderTbody','prodTbody','clientTbody','productTiles','corridorGrid','cGestPdv','cGestOrders']) $(id).replaceChildren();
  for (const chart of Object.values(CHARTS)) chart.destroy();
  CHARTS = {};
  $('periodPick').replaceChildren(new Option('Todo el rango', ''));
}

async function syncData(manual = false, overrideUrl) {
  clearTimeout(retryHandle);
  const base = overrideUrl || boundApiUrl;
  if (!base) {
    resetView();
    setConnState('sy', 'Falta conectar el servicio PDV');
    $('apiDrawer').classList.add('open');
    setBannerError('Pega el enlace de tu nuevo servicio de Render en el campo de arriba y pulsa Conectar.');
    return;
  }
  const f = readFilters();
  if (!f.from || !f.to) {
    generation++; activeRequest?.abort(); activeRequest = null; requestKey = '';
    resetView(); setConnState('sy', 'Completa ambas fechas de registro'); return;
  }
  const query = new URL(base);
  query.searchParams.set('from', f.yoyFrom); query.searchParams.set('to', f.to);
  const key = query.href;
  if (key === requestKey && activeRequest) return;
  if (key !== requestKey) {
    generation++; activeRequest?.abort(); resetView();
    requestKey = key; boundApiUrl = base;
    setBannerError(''); setConnState('sy', 'Consultando órdenes por fecha de registro…');
  }
  const myGeneration = generation;
  const ctrl = new AbortController();
  activeRequest = ctrl;
  const timeout = setTimeout(() => ctrl.abort(), 90000);
  let next = intervalMs;
  try {
    const response = await fetch(query, { cache: 'no-store', signal: ctrl.signal, headers: revision ? { 'If-None-Match': revision } : {} });
    if (myGeneration !== generation) return;
    if (response.status === 202) {
      const data = await response.json();
      if (myGeneration !== generation) return;
      if (data.protocol !== 'demo-pdv/6.2') throw new Error('Ese servicio no corresponde al tablero PDV 6.2.');
      setConnState('sy', 'Azure está preparando el rango…'); setBannerError('');
      next = 2000; return;
    }
    if (response.status !== 304) {
      const jsonType = response.headers.get('content-type') || '';
      if (!jsonType.includes('application/json')) throw new Error('El enlace no respondió como una API PDV (HTTP ' + response.status + ').');
      const data = await response.json();
      if (myGeneration !== generation) return;
      if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status);
      if (data.protocol !== 'demo-pdv/6.2' || !Array.isArray(data.ordenes)) throw new Error('Este enlace no corresponde a la API del nuevo proyecto PDV.');
      const names = new Map();
      sourceRows = data.ordenes;
      for (const row of sourceRows) {
        const name = String(row.gestor_pdv || '').trim();
        const key = name.toUpperCase();
        if (!names.has(key)) names.set(key, name);
        row.gestor_pdv = names.get(key);
        row.tipo_producto = row.tipo_producto || 'SIN TIPO';
        row.cliente = row.cliente || 'SIN CLIENTE';
      }
      ALL = sourceRows.filter(o => PdvMetrics.visible(o.gestor_pdv));
      loadedKey = requestKey;
      populateSelectors(); applyAll(); processDeltaNotifications(ALL);
      $('dashboard').setAttribute('aria-busy', 'false');
      $('btnCsv').disabled = false;
      revision = response.headers.get('ETag') || '';
      checkedAt = data.lastUpdated;
    }
    if (!loadedKey) throw new Error('Falta la primera lectura completa de Azure.');
    checkedAt = response.headers.get('X-PDV-Checked') || checkedAt;
    intervalMs = Math.max(10000, Number(response.headers.get('X-PDV-Interval')) || 10000);
    next = intervalMs;
    const time = new Date(checkedAt).toLocaleTimeString('es-PE', { timeZone:'America/Lima', hour12:false });
    const state = response.headers.get('X-PDV-State');
    if (state === 'stale') {
      setConnState('er', 'Última lectura válida ' + time + ' · actualización pendiente');
      const encoded = response.headers.get('X-PDV-Error');
      setBannerError((encoded ? decodeURIComponent(encoded) + ' ' : '') + 'Se conserva la última lectura del rango.');
    } else {
      const prefix = state === 'refreshing' ? 'Actualizando' : CUR_ROWS.length ? 'Conectado' : 'Conectado · sin órdenes en la selección';
      setConnState(state === 'refreshing' ? 'sy' : 'ok', prefix + ' · última lectura ' + time + ' Lima');
      setBannerError('');
      if (state === 'refreshing') next = 2000;
    }
    if (location.protocol === 'file:') remember(base);
    $('apiUrlInput').value = base;
    $('openService').href = new URL(base).origin;
    $('openService').hidden = false;
  } catch (error) {
    if (myGeneration !== generation) return;
    const failure = error.name === 'AbortError' ? 'El servicio tardó en responder.' : error.message || String(error);
    setConnState('er', loadedKey ? 'Sin actualización · se conserva la última lectura' : 'Datos no disponibles');
    setBannerError(failure + (loadedKey ? ' Última lectura: ' + new Date(checkedAt).toLocaleString('es-PE', { timeZone: 'America/Lima' }) : ' Revisa el enlace y el estado del servicio en API.'));
  } finally {
    clearTimeout(timeout);
    if (myGeneration === generation) {
      activeRequest = null;
      if (!document.hidden) retryHandle = setTimeout(() => syncData(), next);
    }
  }
}
async function probeDiagnostic() {
  try {
    const target = new URL(endpoint($('apiUrlInput').value || boundApiUrl));
    target.pathname = '/api/aduanas/status';
    const f = readFilters();
    if (f.from && f.to) { target.searchParams.set('from', f.yoyFrom); target.searchParams.set('to', f.to); }
    const response = await fetch(target, { cache: 'no-store' });
    const data = await response.json();
    if (data.protocol !== 'demo-pdv/6.2') throw new Error('El servicio no reconoce el protocolo PDV 6.2.');
    $('diagBox').textContent = [data.configured ? 'Acceso SQL configurado' : 'Faltan variables de Azure', data.error ||
      (data.isRefreshing ? 'Consulta en curso' : data.connected ? 'Lectura de Azure correcta' : 'Todavía no hay lectura de ese rango'),
      data.count == null ? '' : data.count + ' filas en la ventana con comparativo'].filter(Boolean).join(' · ');
  } catch (error) { $('diagBox').textContent = error.message; }
}




['fFrom', 'fTo'].forEach(id => {
  $(id).onchange = () => {
    document.querySelectorAll('[data-range]').forEach(b => b.classList.remove('active'));
    onDateRangeChanged();
  };
});

['fProd', 'fSede', 'fReg', 'fRegCode'].forEach(id => {
  $(id).onchange = () => { ORDER_PAGE = 0; applyAll(); };
});

$('fGest').onchange = () => { SEL_GESTOR = $('fGest').value; applyAll(); };

document.querySelectorAll('[data-range]').forEach(btn => {
  btn.onclick = () => setQuickRange(btn.dataset.range);
});

document.querySelectorAll('[data-gran]').forEach(btn => {
  btn.onclick = () => {
    SEL_PERIODO = null; ORDER_PAGE = 0; CHART_GRANULARITY = btn.dataset.gran;
    document.querySelectorAll('[data-gran]').forEach(b => b.classList.toggle('active', b === btn));
    applyAll();
  };
});

$('periodPick').onchange = () => { SEL_PERIODO = $('periodPick').value || null; ORDER_PAGE = 0; applyAll(); };
$('btnClearMonth').onclick = () => {
  if (!SEL_PERIODO) return;
  SEL_PERIODO = null;
  applyAll();
};

$('corridorGrid').onclick = e => {
  const box = e.target.closest('.corridor-box');
  if (!box) return;
  $('fSede').value = box.dataset.sede;
  applyAll();
};

$('prodTbody').onclick = e => {
  const row = e.target.closest('tr[data-prod]');
  if (!row) return;
  const prod = row.dataset.prod;
  $('fProd').value = $('fProd').value === prod ? 'TODOS' : prod;
  applyAll();
};

$('qSearch').oninput = () => { ORDER_PAGE = 0; renderOrderTable(); };
$('btnPrevOrders').onclick = () => { ORDER_PAGE = Math.max(0, ORDER_PAGE - 1); renderOrderTable(); };
$('btnNextOrders').onclick = () => { ORDER_PAGE += 1; renderOrderTable(); };
$('btnCsv').onclick = exportCsv;
$('btnRef').onclick = () => syncData(true, boundApiUrl || undefined);
$('btnClr').onclick = () => {
  ['fProd', 'fSede', 'fGest', 'fReg', 'fRegCode'].forEach(id => { $(id).value = 'TODOS'; });
  $('qSearch').value = '';
  ORDER_PAGE = 0;
  SEL_GESTOR = 'TODOS';
  SEL_PERIODO = null;
  setQuickRange('LAST12M');
};

$('btnCloseErr').onclick = () => {
  $('errBanner').className = 'dismiss-banner';
};

$('btnApiCfg').onclick = () => $('apiDrawer').classList.toggle('open');
$('btnConnectNow').onclick = () => {
  try { syncData(true, endpoint($('apiUrlInput').value.trim())); }
  catch (error) { setBannerError(error.message); }
};
$('btnRunDiag').onclick = probeDiagnostic;
document.querySelectorAll('.preset-pill').forEach(btn => {
  if (btn.dataset.preset === 'ORIGIN' && location.protocol === 'file:') { btn.hidden = true; return; }
  btn.onclick = () => {
    const base = btn.dataset.preset === 'LOCAL' ? 'http://localhost:3000' : location.origin;
    $('apiUrlInput').value = base; syncData(true, endpoint(base));
  };
});

$('btnLiveFeed').onclick = () => {
  $('liveFeedDrawer').classList.toggle('open');
  if ($('liveFeedDrawer').classList.contains('open')) {
    unreadFeed = 0;
    $('liveBadge').textContent = '0';
  }
};

$('btnClearFeed').onclick = () => {
  $('liveFeedList').innerHTML = '<div class="feed-row" style="color:var(--tx-sec)">Bitácora limpiada.</div>';
  unreadFeed = 0;
  $('liveBadge').textContent = '0';
};

Chart.register({
  id: 'pdvLabels',
  afterDatasetsDraw(chart) {
    if (chart.canvas.id !== 'cYoy' || chart.width < 540 || chart.data.labels.length > 14) return;
    const ctx = chart.ctx, chartArea = chart.chartArea;
    ctx.save(); ctx.font = '600 10px system-ui'; ctx.textAlign = 'center';
    chart.data.datasets.forEach((dataset, index) => {
      if (!chart.isDatasetVisible(index) || !['PDV Acumulado','PDV YoY %'].includes(dataset.label)) return;
      const percent = dataset.yAxisID === 'y1';
      const places = chart.getDatasetMeta(index).data;
      places.forEach((element, n) => {
        const value = dataset.data[n];
        if (value == null || value === 0) return;
        if (!percent && element.base-element.y < 22) return;
        const label = percent ? fmtNum(value, 1) + '%' : fmtNum(value, 0);
        const width = ctx.measureText(label).width;
        const y = Math.max(chartArea.top + 10, Math.min(chartArea.bottom - 4, element.y + (percent ? -9 : 14)));
        const x = Math.max(chartArea.left + width/2 + 1, Math.min(chartArea.right - width/2 - 1, element.x));
        if (percent) { ctx.fillStyle = '#26152b'; ctx.fillRect(x-width/2-3,y-10,width+6,13); }
        ctx.fillStyle = percent ? '#ffb9bb' : '#ffffff'; ctx.fillText(label, x, y);
      });
    });
    ctx.restore();
  }
});

Chart.defaults.color = '#d8c7d2';
Chart.defaults.borderColor = 'rgba(255, 255, 255, 0.08)';
Chart.defaults.font.family = '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';

document.addEventListener('visibilitychange', () => { if (!document.hidden) syncData(); });
boundApiUrl = location.protocol === 'file:' ? storedEndpoint() : endpoint(location.origin);
$('apiUrlInput').value = boundApiUrl || '';
setQuickRange('LAST12M');
