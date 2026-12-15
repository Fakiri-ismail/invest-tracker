import { CLASSES, KINDS, RANGES, Portfolio, cashFlow, demoData, isoDay } from './engine.js';
import { makeFormatters, esc, gainClass } from './format.js';
import { lineChart, donut, bars } from './charts.js';
import * as store from './store.js';
import * as cloud from './cloud.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const sheetRoot = $('#sheet-root');

const ui = {
  tab: 'overview',
  heroRange: '6M',
  anaRange: '1Y',
  filter: 'all',
  search: '',
};

let F = makeFormatters(store.get().settings.currency);
let deferredInstall = null;

// ---- Small view helpers -----------------------------------------------------

const icon = (glyph, color) =>
  `<span class="ico" style="--c:${color}" aria-hidden="true">${glyph}</span>`;

function statCard(title, value, glyph, color, cls = '') {
  return `<div class="card stat">
    ${icon(glyph, color)}
    <div><div class="muted small">${title}</div><div class="stat-v ${cls}">${value}</div></div>
  </div>`;
}

function rangePicker(active, attr) {
  return `<div class="range" role="tablist">${RANGES.map(
    (r) => `<button role="tab" aria-selected="${r === active}" class="${r === active ? 'on' : ''}" data-${attr}="${r}">${r}</button>`
  ).join('')}</div>`;
}

function holdingRow({ asset, s }) {
  const c = CLASSES[asset.cls];
  return `<div class="row">
    ${icon(c.glyph, c.color)}
    <div class="grow"><div class="t">${esc(asset.name)}</div><div class="muted small">${esc(asset.symbol || c.title)}</div></div>
    <div class="right"><div class="t num">${F.money(s.value)}</div>
      <div class="small bold ${gainClass(s.ret)}">${F.pctSigned(s.ret)}</div></div>
  </div>`;
}

function txRow(t, asset) {
  const k = KINDS[t.kind];
  let right;
  if (t.kind === 'valuation') {
    right = `<div class="t num">${F.money(t.price)}</div><div class="muted small">new price</div>`;
  } else {
    const cf = cashFlow(t);
    right = `<div class="t num ${cf >= 0 ? 'pos' : ''}">${F.signed(cf)}</div>` +
      (t.kind === 'income' ? '' : `<div class="muted small">${F.num(t.qty)} × ${F.money(t.price)}</div>`);
  }
  return `<button class="row tx" data-edit="${t.id}">
    ${icon(k.glyph, k.color)}
    <div class="grow"><div class="t">${esc(asset?.name ?? 'Unknown')}</div>
      <div class="muted small">${k.title} · ${F.date(t.date)}</div></div>
    <div class="right">${right}</div>
  </button>`;
}

// ---- Views -----------------------------------------------------------------

function renderOverview(p) {
  const { assets, txs } = store.get();
  if (!assets.length) {
    return `<div class="card empty">
      <div class="empty-ico">◔</div>
      <h2>Your portfolio starts here</h2>
      <p class="muted">Add your first transaction to see your value, allocation and performance.</p>
      <button class="btn primary" data-act="add">+ Add a transaction</button>
      <button class="btn link" data-act="demo">Load demo data</button>
    </div>`;
  }
  const s = p.summary();
  const holdings = p.holdings();
  const alloc = p.allocation();
  const recent = [...p.txs].reverse().slice(0, 4);
  const byId = new Map(assets.map((a) => [a.id, a]));

  return `
  ${backupBanner()}
  <section class="hero">
    <div class="muted" id="hero-label">Total portfolio</div>
    <div class="hero-v" id="hero-value">${F.money(s.value)}</div>
    <div class="chip ${gainClass(s.totalGain)}">${s.totalGain >= 0 ? '↗' : '↘'} ${F.signed(s.totalGain)} · ${F.pctSigned(s.ret)}</div>
    <div id="hero-chart" class="chart"></div>
    <div class="legend small muted"><span><i style="background:#5EEAD4"></i>Value</span><span><i class="dash"></i>Invested</span></div>
    ${rangePicker(ui.heroRange, 'hr')}
  </section>

  <div class="grid2">
    ${statCard('Invested', F.money(s.invested), '↓', '#8B7CFF')}
    ${statCard('Gain', F.signed(s.totalGain), '↗', '#34D399', gainClass(s.totalGain))}
    ${statCard('Income', F.money(s.income), '✦', '#FBBF24')}
    ${statCard('Realized', F.signed(s.realized), '✓', '#38BDF8', gainClass(s.realized))}
  </div>

  <section class="card">
    <h3>Allocation</h3>
    <div class="alloc">
      ${donut(alloc.map((a) => ({ share: a.share, color: CLASSES[a.cls].color })))}
      <ul class="legend-list">${alloc
        .map((a) => `<li><i style="background:${CLASSES[a.cls].color}"></i><span class="grow">${CLASSES[a.cls].title}</span><b class="num">${F.pct(a.share)}</b></li>`)
        .join('')}</ul>
    </div>
  </section>

  <section class="card">
    <div class="head"><h3>Holdings</h3><span class="muted small">${holdings.length} positions</span></div>
    ${holdings.slice(0, 6).map(holdingRow).join('')}
  </section>

  <section class="card">
    <div class="head"><h3>Recent activity</h3></div>
    ${recent.map((t) => txRow(t, byId.get(t.assetId))).join('')}
  </section>`;
}

function filteredTxs(p) {
  const q = ui.search.trim().toLowerCase();
  const byId = new Map(store.get().assets.map((a) => [a.id, a]));
  return [...p.txs]
    .reverse()
    .filter((t) => (ui.filter === 'all' || t.kind === ui.filter) && (!q || (byId.get(t.assetId)?.name || '').toLowerCase().includes(q)))
    .map((t) => ({ t, a: byId.get(t.assetId) }));
}

function activityList(p) {
  const rows = filteredTxs(p);
  if (!rows.length) {
    return `<div class="card empty small"><p class="muted">${store.get().txs.length ? 'No transaction matches your filters.' : 'No transactions yet. Tap + to record your first one.'}</p></div>`;
  }
  const groups = new Map();
  for (const r of rows) {
    const key = r.t.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.entries()]
    .map(([key, list]) => `<h4 class="month">${F.month(new Date(key + '-01T12:00:00'))}</h4>
      <div class="card list">${list.map(({ t, a }) => txRow(t, a)).join('')}</div>`)
    .join('');
}

function renderActivity(p) {
  const chips = ['all', ...Object.keys(KINDS)]
    .map((k) => `<button class="pill ${ui.filter === k ? 'on' : ''}" data-filter="${k}">${k === 'all' ? 'All' : KINDS[k].title}</button>`)
    .join('');
  return `
    <input id="search" class="search" type="search" placeholder="Search an asset" value="${esc(ui.search)}" autocomplete="off" />
    <div class="pills">${chips}</div>
    <div id="activity-list">${activityList(p)}</div>`;
}

function renderAnalytics(p) {
  if (!store.get().assets.length) {
    return `<div class="card empty"><div class="empty-ico">▥</div><h2>No data yet</h2><p class="muted">Add transactions to unlock analytics.</p></div>`;
  }
  const s = p.summary();
  const holdings = p.holdings();
  const lo = Math.min(0, ...holdings.map((h) => h.s.ret));
  const hi = Math.max(0, ...holdings.map((h) => h.s.ret));
  const span = hi - lo || 1;
  const zero = (-lo / span) * 100;

  const perf = holdings
    .map(({ asset, s: st }) => {
      const w = (Math.abs(st.ret) / span) * 100;
      const left = st.ret >= 0 ? zero : zero - w;
      return `<div class="perf">
        <div class="small perf-name">${esc(asset.name)}</div>
        <div class="perf-track"><i class="zero" style="left:${zero}%"></i>
          <b class="${st.ret >= 0 ? 'bg-pos' : 'bg-neg'}" style="left:${left}%;width:${Math.max(w, 0.8)}%"></b></div>
        <div class="small num bold ${gainClass(st.ret)} perf-val">${F.pctSigned(st.ret)}</div>
      </div>`;
    })
    .join('');

  return `
  <section class="card">
    <h3>Total return</h3>
    <div class="bigpct ${gainClass(s.ret)}">${F.pctSigned(s.ret)} <span class="muted small">on ${F.money(s.invested)} invested</span></div>
    <div class="mini3">
      <div><i style="background:#8B7CFF"></i><div class="muted small">Unrealized</div><b class="num small">${F.signed(s.unrealized)}</b></div>
      <div><i style="background:#38BDF8"></i><div class="muted small">Realized</div><b class="num small">${F.signed(s.realized)}</b></div>
      <div><i style="background:#FBBF24"></i><div class="muted small">Income</div><b class="num small">${F.signed(s.income)}</b></div>
    </div>
  </section>

  <section class="card">
    <h3>Value vs. invested capital</h3>
    <div id="ana-chart" class="chart"></div>
    ${rangePicker(ui.anaRange, 'ar')}
  </section>

  <section class="card">
    <h3>Return by asset</h3>
    ${perf || '<p class="muted small">No open positions.</p>'}
  </section>

  <section class="card">
    <h3>By asset class</h3>
    ${p.byClass().map((c) => `<div class="row">${icon(CLASSES[c.cls].glyph, CLASSES[c.cls].color)}
      <div class="grow"><div class="t">${CLASSES[c.cls].title}</div><div class="muted small">${F.money(c.value)}</div></div>
      <div class="t num ${gainClass(c.ret)}">${F.pctSigned(c.ret)}</div></div>`).join('')}
  </section>

  <section class="card">
    <div class="head"><h3>Monthly contributions</h3><span class="muted small">last 12 months</span></div>
    <div id="flow-chart" class="chart"></div>
  </section>`;
}

const DAY_MS = 864e5;
const standalone = () => !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
let persisted = null;

function lastSafeCopy() {
  const st = store.get().settings;
  return Math.max(st.lastBackupAt || 0, cloud.isConnected() ? st.lastSyncAt || 0 : 0);
}

function backupBanner() {
  const last = lastSafeCopy();
  if (!store.hasData() || Date.now() - last < 7 * DAY_MS) return '';
  return `<div class="card banner">
    <div class="grow"><div class="t" style="white-space:normal">Your data is only on this device</div>
    <div class="muted small">${last ? `Last backup: ${F.date(new Date(last))}.` : 'No backup yet.'} Connect Google Drive or save a copy to iCloud so it can never be lost.</div></div>
    <button class="btn small-btn" data-act="goto-settings">Set up</button>
  </div>`;
}

function syncLine() {
  const st = cloud.state;
  const time = st.at ? new Date(st.at).toLocaleString(navigator.language, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  if (st.kind === 'syncing') return '<span class="muted">Syncing…</span>';
  if (st.kind === 'ok') return `<span class="pos">● Synced</span> <span class="muted">${esc(time)}</span>`;
  if (st.kind === 'off') return '<span class="muted">Not connected</span>';
  return `<span class="warn">● ${esc(st.msg || 'Not synced')}</span>`;
}

function renderSettings() {
  const { settings } = store.get();
  const cur = ['EUR', 'USD', 'GBP', 'CHF', 'CAD'];
  const cid = cloud.clientId();
  const connected = cloud.isConnected();
  const lastBackup = settings.lastBackupAt ? F.date(new Date(settings.lastBackupAt)) : 'never';

  let drive;
  if (!cid) {
    drive = `<p class="muted small">One-time setup (about 5 minutes): create a free Google OAuth Client ID and paste it here.</p>
      <input id="client-id" class="field" placeholder="1234567890-abc….apps.googleusercontent.com" autocomplete="off" autocapitalize="off" spellcheck="false" />
      <button class="btn" data-act="gd-saveid">Save Client ID</button>`;
  } else if (!connected) {
    drive = `<button class="btn primary" data-act="gd-connect">Connect Google Drive</button>
      <p class="muted small" style="margin-top:10px">Client ID saved. <button class="inline-link" data-act="gd-changeid">Change</button></p>`;
  } else {
    drive = `<div class="small" id="sync-line" style="margin-bottom:12px">${syncLine()}</div>
      <div class="btns"><button class="btn" data-act="gd-sync">Sync now</button><button class="btn danger" data-act="gd-disconnect">Disconnect</button></div>`;
  }

  const installed = standalone();
  const storageLine = persisted === true ? '<span class="pos">● Persistent storage granted</span>'
    : persisted === false ? '<span class="warn">● Browser may clear this data if space runs low</span>'
    : '<span class="muted">Persistent storage: unknown</span>';

  return `
  <section class="card">
    <h3>Google Drive sync</h3>
    <p class="muted small" style="margin-bottom:12px">Keeps an automatic private copy in a hidden app folder of your Google Drive. InvestTrack cannot see any of your other Drive files.</p>
    ${drive}
  </section>
  <section class="card">
    <h3>iCloud Drive / Files</h3>
    <p class="muted small" style="margin-bottom:12px">Web apps cannot write to iCloud automatically. Tap <b>Save to Files</b>, then choose <b>iCloud Drive</b>. To restore, tap <b>Import</b> and pick the file. Last backup: ${lastBackup}.</p>
    <div class="btns"><button class="btn" data-act="share">Save to Files</button><button class="btn" data-act="import">Import</button></div>
    <input type="file" id="import-file" accept="application/json,.json" hidden />
  </section>
  <section class="card">
    <h3>Storage protection</h3>
    <div class="small" style="display:flex;flex-direction:column;gap:6px">
      <div>${installed ? '<span class="pos">● Installed on Home Screen</span>' : '<span class="warn">● Not installed: Safari may erase browser data after a week unused. Add to Home Screen.</span>'}</div>
      <div>${storageLine}</div>
    </div>
    <p class="muted small" style="margin-top:10px">Even so, no browser guarantees permanent storage. Your cloud copy is the real safety net.</p>
  </section>
  <section class="card">
    <h3>Currency</h3>
    <select id="currency" class="field">${cur.map((c) => `<option ${c === settings.currency ? 'selected' : ''}>${c}</option>`).join('')}</select>
    <p class="muted small">Display only. Amounts are not converted.</p>
  </section>
  <section class="card">
    <h3>Your data</h3>
    <div class="btns">
      <button class="btn" data-act="demo">Load demo data</button>
      <button class="btn danger" data-act="wipe">Delete all data</button>
    </div>
  </section>
  <section class="card">
    <h3>Install</h3>
    ${deferredInstall ? '<button class="btn primary" data-act="install">Install InvestTrack</button>' : ''}
    <p class="muted small">iPhone: open this page in Safari → Share → <b>Add to Home Screen</b>.<br>Android / desktop Chrome: menu → <b>Install app</b>.</p>
  </section>
  <p class="muted small center">InvestTrack · manual tracking, no account, no tracking.</p>`;
}

// ---- Rendering -------------------------------------------------------------

const TITLES = { overview: 'InvestTrack', activity: 'Transactions', analytics: 'Analytics', settings: 'Settings' };

function render() {
  const { assets, txs } = store.get();
  const p = new Portfolio(assets, txs);
  $('#title').textContent = TITLES[ui.tab];
  document.querySelectorAll('[data-tab]').forEach((b) => {
    const on = b.dataset.tab === ui.tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-current', on ? 'page' : 'false');
  });
  $('#gear').hidden = ui.tab === 'settings';
  $('#add').hidden = ui.tab === 'settings';

  view.innerHTML =
    ui.tab === 'overview' ? renderOverview(p)
    : ui.tab === 'activity' ? renderActivity(p)
    : ui.tab === 'analytics' ? renderAnalytics(p)
    : renderSettings();

  drawCharts(p);
}

function drawCharts(p) {
  const hero = $('#hero-chart');
  if (hero) {
    const s = p.summary();
    const label = $('#hero-label'), value = $('#hero-value');
    lineChart(hero, p.series(ui.heroRange), {
      height: 170,
      onHover: (pt) => {
        label.textContent = pt ? F.date(new Date(pt.t)) : 'Total portfolio';
        value.textContent = F.money(pt ? pt.v : s.value);
      },
    });
  }
  const ana = $('#ana-chart');
  if (ana) {
    lineChart(ana, p.series(ui.anaRange, 30), {
      height: 190, axes: true, band: true,
      fmtY: F.compact, fmtX: (t) => F.monthShort(new Date(t)),
    });
  }
  const flow = $('#flow-chart');
  if (flow) {
    bars(flow, p.monthlyFlows().map((m) => ({ label: F.monthNarrow(m.month), v: m.net })), { fmtY: F.compact });
  }
}

// ---- Transaction sheet ------------------------------------------------------

const parseNum = (s) => {
  const n = Number(String(s).trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

function openSheet(tx = null) {
  const data = store.get();
  const hasAssets = data.assets.length > 0;
  const f = {
    kind: tx?.kind ?? 'buy',
    assetId: tx?.assetId ?? (hasAssets ? data.assets[0].id : '__new'),
    cls: 'stocks',
    date: tx?.date ?? isoDay(),
  };

  sheetRoot.innerHTML = `
  <div class="scrim" data-close></div>
  <form class="sheet" id="tx-form" novalidate role="dialog" aria-modal="true" aria-label="${tx ? 'Edit transaction' : 'New transaction'}">
    <div class="sheet-head">
      <button type="button" class="btn link" data-close>Cancel</button>
      <b>${tx ? 'Edit transaction' : 'New transaction'}</b>
      <button type="submit" class="btn link strong" id="save" disabled>Save</button>
    </div>
    <div class="sheet-body">
      <div class="seg" id="kind-seg">${Object.entries(KINDS).map(([k, v]) => `<button type="button" data-kind="${k}" class="${k === f.kind ? 'on' : ''}">${v.title}</button>`).join('')}</div>

      <label class="lbl">Asset</label>
      <select id="asset" class="field" ${tx ? 'disabled' : ''}>
        ${data.assets.map((a) => `<option value="${a.id}" ${a.id === f.assetId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
        ${tx ? '' : `<option value="__new" ${f.assetId === '__new' ? 'selected' : ''}>+ New asset…</option>`}
      </select>
      <div id="new-asset" hidden>
        <input id="name" class="field" placeholder="Name (e.g. MSCI World ETF)" maxlength="60" autocomplete="off" />
        <input id="symbol" class="field" placeholder="Ticker / reference (optional)" maxlength="20" autocomplete="off" />
        <select id="cls" class="field">${Object.entries(CLASSES).map(([k, v]) => `<option value="${k}">${v.title}</option>`).join('')}</select>
      </div>

      <div class="two">
        <div id="qty-wrap"><label class="lbl" id="qty-lbl">Quantity</label><input id="qty" class="field" inputmode="decimal" placeholder="0" /></div>
        <div><label class="lbl" id="price-lbl">Price per unit</label><input id="price" class="field" inputmode="decimal" placeholder="0" /></div>
      </div>
      <div class="two">
        <div id="fees-wrap"><label class="lbl">Fees / taxes</label><input id="fees" class="field" inputmode="decimal" placeholder="0" /></div>
        <div><label class="lbl">Date</label><input id="date" class="field" type="date" max="${isoDay()}" value="${f.date}" /></div>
      </div>
      <label class="lbl">Note</label>
      <input id="note" class="field" placeholder="Optional" maxlength="120" />

      <div id="total" class="total" hidden><span class="muted">Total</span><b id="total-v" class="num"></b></div>
      <p id="hint" class="muted small" hidden>Use a valuation to update the current price of a savings account, life-insurance fund or private-market holding without buying or selling.</p>
      ${tx ? '<button type="button" class="btn danger wide" id="del">Delete transaction</button>' : ''}
    </div>
  </form>`;

  const form = $('#tx-form');
  const g = (id) => $('#' + id, form);

  if (tx) {
    g('price').value = String(tx.price);
    g('qty').value = tx.kind === 'income' || tx.kind === 'valuation' ? '' : String(tx.qty);
    g('fees').value = tx.fees ? String(tx.fees) : '';
    g('note').value = tx.note || '';
  }

  const currentClass = () =>
    g('asset').value === '__new' ? g('cls').value : data.assets.find((a) => a.id === g('asset').value)?.cls ?? 'stocks';

  function sync() {
    const isNew = g('asset').value === '__new';
    g('new-asset').hidden = !isNew;
    g('qty-wrap').hidden = !(f.kind === 'buy' || f.kind === 'sell');
    g('fees-wrap').hidden = f.kind === 'valuation';
    g('qty-lbl').textContent = CLASSES[currentClass()].qty;
    g('price-lbl').textContent = f.kind === 'income' ? 'Amount received' : f.kind === 'valuation' ? 'New price per unit' : 'Price per unit';
    g('hint').hidden = f.kind !== 'valuation';

    const qty = parseNum(g('qty').value), price = parseNum(g('price').value), fees = parseNum(g('fees').value);
    const trade = f.kind === 'buy' || f.kind === 'sell';
    g('total').hidden = !(trade && qty > 0 && price > 0);
    g('total-v').textContent = F.money(qty * price + (f.kind === 'buy' ? fees : -fees));

    const assetOk = isNew ? g('name').value.trim().length > 0 : !!g('asset').value;
    g('save').disabled = !(assetOk && price > 0 && (!trade || qty > 0));
  }

  form.addEventListener('input', sync);
  g('asset').addEventListener('change', sync);
  g('kind-seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    f.kind = b.dataset.kind;
    g('kind-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    sync();
  });

  const close = () => { sheetRoot.innerHTML = ''; document.body.classList.remove('modal'); };
  form.parentElement.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', function esc_(e) {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc_); }
  });

  g('del')?.addEventListener('click', () => {
    if (!confirm('Delete this transaction?')) return;
    const d = store.get();
    d.txs = d.txs.filter((t) => t.id !== tx.id);
    d.assets = d.assets.filter((a) => d.txs.some((t) => t.assetId === a.id));
    store.save();
    close();
    render();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (g('save').disabled) return;
    const d = store.get();
    let assetId = g('asset').value;
    if (assetId === '__new') {
      assetId = store.uid();
      d.assets.push({ id: assetId, name: g('name').value.trim(), symbol: g('symbol').value.trim().toUpperCase(), cls: g('cls').value });
    }
    const trade = f.kind === 'buy' || f.kind === 'sell';
    const rec = {
      id: tx?.id ?? store.uid(),
      assetId,
      kind: f.kind,
      qty: trade ? parseNum(g('qty').value) : 1,
      price: parseNum(g('price').value),
      fees: f.kind === 'valuation' ? 0 : parseNum(g('fees').value),
      date: g('date').value || isoDay(),
      note: g('note').value.trim(),
    };
    if (tx) d.txs[d.txs.findIndex((t) => t.id === tx.id)] = rec;
    else d.txs.push(rec);
    store.save();
    close();
    render();
  });

  document.body.classList.add('modal');
  sync();
  if (!tx) (hasAssets ? g('qty') : g('name')).focus({ preventScroll: true });
}

// ---- Actions ---------------------------------------------------------------

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function markBackup() {
  store.get().settings.lastBackupAt = Date.now();
  store.save({ touch: false });
  render();
}

/** iOS: opens the share sheet (Save to Files → iCloud Drive). Elsewhere: downloads the file. */
async function shareBackup() {
  const name = `investtrack-backup-${isoDay()}.json`;
  const text = JSON.stringify(store.snapshot(), null, 2);
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'InvestTrack backup' });
      return markBackup();
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  download(name, text);
  markBackup();
}

/** Asked by the sync engine when both the cloud and this device hold different data. */
async function askConflict({ remoteAt, remoteTx, localTx }) {
  const when = new Date(remoteAt).toLocaleString(navigator.language, { dateStyle: 'medium', timeStyle: 'short' });
  if (confirm(`Google Drive has a newer copy (${remoteTx} transactions, saved ${when}) than this device (${localTx} transactions).\n\nOK = use the Google Drive copy.\nCancel = other options.`)) return 'cloud';
  if (confirm('Overwrite the Google Drive copy with the data on this device?')) return 'device';
  return 'cancel';
}

function afterSync(result) {
  if (result === 'restored') ui.tab = 'overview';
  render();
}

function loadDemo() {
  const d = store.get();
  const warn = cloud.isConnected() ? ' It will also replace the copy in Google Drive.' : '';
  if ((d.assets.length || warn) && !confirm('This replaces your current data with a demo portfolio.' + warn + ' Continue?')) return;
  store.replaceAll({ ...demoData(), settings: d.settings });
  ui.tab = 'overview';
  render();
}

async function wipeAll() {
  if (!confirm('Delete ALL your data on this device? This cannot be undone.')) return;
  const settings = store.get().settings;
  const wipeCloud = cloud.isConnected() && confirm('Also erase the copy in Google Drive?\n\nOK = erase it too.\nCancel = keep it (this device will be disconnected from Drive).');
  if (cloud.isConnected() && !wipeCloud) cloud.disconnect();
  store.replaceAll({ assets: [], txs: [], settings });
  render();
  if (wipeCloud) afterSync(await cloud.sync({ interactive: true, force: 'device' }));
}

document.addEventListener('click', async (e) => {
  const t = e.target;
  const tab = t.closest('[data-tab]');
  if (tab) { ui.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); return; }
  if (t.closest('#gear')) { ui.tab = 'settings'; render(); window.scrollTo(0, 0); return; }
  if (t.closest('#add')) return openSheet();
  const hr = t.closest('[data-hr]');
  if (hr) { ui.heroRange = hr.dataset.hr; return render(); }
  const ar = t.closest('[data-ar]');
  if (ar) { ui.anaRange = ar.dataset.ar; return render(); }
  const fl = t.closest('[data-filter]');
  if (fl) { ui.filter = fl.dataset.filter; return render(); }
  const ed = t.closest('[data-edit]');
  if (ed) {
    const tx = store.get().txs.find((x) => x.id === ed.dataset.edit);
    if (tx) openSheet(tx);
    return;
  }
  const act = t.closest('[data-act]')?.dataset.act;
  if (!act) return;
  if (act === 'add') openSheet();
  else if (act === 'demo') loadDemo();
  else if (act === 'goto-settings') { ui.tab = 'settings'; render(); window.scrollTo(0, 0); }
  else if (act === 'share') shareBackup();
  else if (act === 'import') $('#import-file').click();
  else if (act === 'wipe') wipeAll();
  else if (act === 'gd-saveid') {
    const v = $('#client-id').value.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(v)) return alert('That does not look like a Google Client ID. It ends with .apps.googleusercontent.com');
    store.get().settings.googleClientId = v;
    store.save({ touch: false });
    render();
  } else if (act === 'gd-changeid') {
    store.get().settings.googleClientId = '';
    store.get().settings.driveConnected = false;
    store.save({ touch: false });
    render();
  } else if (act === 'gd-connect') afterSync(await cloud.connect({ ask: askConflict }));
  else if (act === 'gd-sync') afterSync(await cloud.sync({ interactive: true, ask: askConflict }));
  else if (act === 'gd-disconnect') {
    if (confirm('Disconnect Google Drive on this device? The copy in Drive is kept.')) { cloud.disconnect(); render(); }
  } else if (act === 'install' && deferredInstall) {
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    render();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    ui.search = e.target.value;
    $('#activity-list').innerHTML = activityList(new Portfolio(store.get().assets, store.get().txs));
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'currency') {
    store.get().settings.currency = e.target.value;
    store.save();
    F = makeFormatters(e.target.value);
    render();
  } else if (e.target.id === 'import-file') {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const parsed = store.parseBackup(await file.text());
      if (!confirm(`Import ${parsed.txs.length} transactions? This replaces your current data${cloud.isConnected() ? ' and the Google Drive copy' : ''}.`)) return;
      store.replaceAll(parsed);
      F = makeFormatters(store.get().settings.currency);
      ui.tab = 'overview';
      render();
    } catch (err) {
      alert('Import failed: ' + err.message);
    } finally {
      e.target.value = '';
    }
  }
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  if (ui.tab === 'settings') render();
});

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => !sheetRoot.firstChild && render(), 150);
});

// Day change / returning to the app: refresh "today" based values.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !sheetRoot.firstChild) render();
});

// Ask the browser not to evict our data, and keep the sync status line live.
navigator.storage?.persist?.().then((ok) => { persisted = ok; if (ui.tab === 'settings') render(); }).catch(() => {});
cloud.onStatus(() => {
  const el = document.activeElement;
  const typing = el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && view.contains(el);
  if (sheetRoot.firstChild || typing) return;
  if (ui.tab === 'settings') render();
  else if (cloud.state.kind === 'ok') render();
});

render();
cloud.init();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
  });
}
