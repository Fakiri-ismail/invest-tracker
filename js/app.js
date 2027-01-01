import { CLASSES, KINDS, RANGES, Portfolio, assetTypeBreakdown, assetTypePerformance, assetTypesHeldAt, cashFlow, cashLedgerValid, isoDay, monthlyCashFlow } from './engine.js';
import { makeFormatters, esc, gainClass } from './format.js';
import { lineChart, interactiveDonut, monthlyBars } from './charts.js';
import * as store from './store.js';
import * as neon from './neon.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const sheetRoot = $('#sheet-root');

function defaultDateRange() {
  const to = new Date();
  return {
    from: isoDay(new Date(to.getFullYear(), to.getMonth() - 11, 1)),
    to: isoDay(to),
  };
}

const initialDateRange = defaultDateRange();
const ui = {
  tab: 'overview',
  heroRange: '6M',
  filter: 'all',
  activityFrom: initialDateRange.from,
  activityTo: initialDateRange.to,
  cashFlowFrom: initialDateRange.from,
  cashFlowTo: initialDateRange.to,
  monthlyReturnFrom: initialDateRange.from,
  monthlyReturnTo: initialDateRange.to,
  monthlyCumulativeGainFrom: initialDateRange.from,
  monthlyCumulativeGainTo: initialDateRange.to,
  search: '',
  breakdownFilter: 'etf',
  portfolioAsset: null,
};

let F = makeFormatters(store.get().settings.currency);
let deferredInstall = null;
let loginInProgress = false;
let overviewPortfolioAllocation = { items: [], total: 0 };

// ---- Small view helpers -----------------------------------------------------

const icon = (glyph, color) =>
  `<span class="ico" style="--c:${color}" aria-hidden="true">${glyph}</span>`;

function metricCard(title, value, detail, glyph, color, cls = '') {
  return `<section class="card metric-card">
    ${icon(glyph, color)}
    <div class="metric-copy">
      <div class="muted small">${title}</div>
      <div class="metric-value num ${cls}">${value}</div>
      ${detail ? `<div class="muted small metric-detail">${detail}</div>` : ''}
    </div>
  </section>`;
}

function rangePicker(active, attr, ranges = RANGES) {
  return `<div class="range" role="tablist">${ranges.map(
    (r) => `<button role="tab" aria-selected="${r === active}" class="${r === active ? 'on' : ''}" data-${attr}="${r}">${r}</button>`
  ).join('')}</div>`;
}

const classInfo = (cls) => CLASSES[cls] || { title: cls, color: '#2E9C5D', glyph: '◆' };
const ALLOCATION_COLORS = {
  private: '#16834A',
  etf: '#E5AE24',
  stocks: '#3478C7',
  crypto: '#8A63C7',
};
const CUSTOM_ALLOCATION_COLORS = ['#D96B4B', '#28A598', '#C85584', '#82963A'];

function assetTypes(assets) {
  const present = new Set(assets.map((asset) => asset.cls).filter(Boolean));
  return [
    ...Object.keys(CLASSES).filter((type) => present.has(type)),
    ...[...present].filter((type) => !CLASSES[type]),
  ];
}

function monthlyMetricItems(p, from, to, metric) {
  const now = new Date();
  const today = isoDay(now);
  const startFilter = from || to;
  const endDate = to || from || today;
  const startDate = startFilter || isoDay(new Date(now.getFullYear(), now.getMonth() - 11, 1));
  if (startDate > endDate) return [];

  const [startYear, startMonth] = startDate.slice(0, 7).split('-').map(Number);
  const [endYear, endMonth] = endDate.slice(0, 7).split('-').map(Number);
  const firstMonth = `${startYear}-${String(startMonth).padStart(2, '0')}`;
  const lastMonth = `${endYear}-${String(endMonth).padStart(2, '0')}`;
  return p.monthlyReturns()
    .filter((record) => record.monthKey >= firstMonth && record.monthKey <= lastMonth &&
      record[metric] !== null)
    .map((record) => ({
      label: F.monthNarrow(record.month),
      monthLabel: F.month(record.month),
      v: record[metric],
    }));
}

function monthlyReturnItems(p, from, to) {
  return monthlyMetricItems(p, from, to, 'monthlyReturn');
}

function monthlyCumulativeGainItems(p, from, to) {
  return monthlyMetricItems(p, from, to, 'cumulativeGain');
}

function setFormulaTooltipOpen(wrapper, open) {
  wrapper.classList.toggle('is-open', open);
  wrapper.querySelector('[data-formula-info-toggle]').setAttribute('aria-expanded', String(open));
  if (open) positionFormulaTooltip(wrapper);
}

function positionFormulaTooltip(wrapper) {
  const tooltip = wrapper.querySelector('.formula-tooltip');
  const wrapperRect = wrapper.getBoundingClientRect();
  const tooltipWidth = tooltip.getBoundingClientRect().width;
  const left = wrapper.classList.contains('formula-info-right')
    ? wrapperRect.right - tooltipWidth
    : wrapperRect.left;
  const minShift = 16 - left;
  const maxShift = window.innerWidth - 16 - left - tooltipWidth;
  const shift = Math.max(minShift, Math.min(0, maxShift));
  wrapper.style.setProperty('--formula-tooltip-shift-x', `${shift}px`);
}

function closeFormulaTooltips() {
  document.querySelectorAll('.formula-info.is-open').forEach((wrapper) => {
    setFormulaTooltipOpen(wrapper, false);
  });
}

function valuationFreshnessNote(p) {
  const valuation = p.valuationAt();
  const latestTransaction = p.txs[p.txs.length - 1];
  return valuation && latestTransaction?.date > valuation.date
    ? '<p class="muted small">Investment transactions are newer than the latest wallet valuation. Update Wallet Valuation for an accurate current total and return.</p>'
    : '';
}

function txRow(t, asset) {
  const k = KINDS[t.kind];
  const cf = cashFlow(t);
  const c = classInfo(asset?.cls);
  return `<button class="row tx" data-edit="${t.id}">
    ${activityIcon(t.kind)}
    <div class="grow"><div class="t">${esc(asset?.name ?? 'Unknown')}</div>
      <div class="muted small">${esc(c.title)} · ${k.title} · ${F.date(t.date)}</div></div>
    <div class="right"><div class="t num">${F.money(t.amount)}</div>
      <div class="muted small">cash flow ${F.signed(cf)}</div></div>
  </button>`;
}

const ACTIVITY_ICONS = {
  buy: { image: 'buy.png', color: '#2062A9' },
  sell: { image: 'sell.png', color: '#E5AE24' },
  deposit: { image: 'down.png', color: '#57B875' },
  withdraw: { image: 'up.png', color: '#FB7185' },
};

function activityIcon(kind) {
  const { image, color } = ACTIVITY_ICONS[kind];
  return `<span class="ico activity-icon" style="--c:${color};--activity-icon:url('./icons/${image}')" aria-hidden="true"><span></span></span>`;
}

function cashRow(transaction) {
  const isDeposit = transaction.kind === 'deposit';
  return `<button type="button" class="row tx" data-edit-cash="${esc(transaction.id)}">
    ${activityIcon(transaction.kind)}
    <div class="grow"><div class="t">${isDeposit ? 'Cash deposit' : 'Cash withdrawal'}</div>
      <div class="muted small">${F.date(transaction.date)}${transaction.note ? ` · ${esc(transaction.note)}` : ''}</div></div>
    <div class="t num ${isDeposit ? 'pos' : 'neg'}">${isDeposit ? '+' : '−'}${F.money(transaction.amount)}</div>
  </button>`;
}

function renderPortfolioBreakdown(p) {
  const { assets } = store.get();
  const breakdown = assetTypeBreakdown(p.assets, p.txs, p.valuesAt());
  const breakdownFilterTypes = [...new Set(['etf', ...assetTypes(assets)])];
  if (!breakdownFilterTypes.includes(ui.breakdownFilter)) {
    ui.breakdownFilter = 'etf';
  }
  const visibleBreakdownRows = breakdown.rows.filter((row) => row.type === ui.breakdownFilter);
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const breakdownActivity = new Map();
  for (const transaction of p.txs) {
    const asset = byId.get(transaction.assetId);
    if (!asset?.cls || transaction.date > isoDay()) continue;
    const activity = breakdownActivity.get(asset.cls) || { buys: 0, sells: 0 };
    if (transaction.kind === 'buy') activity.buys += 1;
    else if (transaction.kind === 'sell') activity.sells += 1;
    breakdownActivity.set(asset.cls, activity);
  }

  return `
    <div class="head"><div><h3>Portfolio breakdown</h3></div></div>
    <div class="pills asset-summary-filters" role="group" aria-label="Filter by asset type">
      ${breakdownFilterTypes.map((type) => `<button type="button" class="pill ${ui.breakdownFilter === type ? 'on' : ''}" data-breakdown-filter="${esc(type)}" aria-pressed="${ui.breakdownFilter === type}">${esc(classInfo(type).title)}</button>`).join('')}
    </div>
    ${breakdown.rows.length ? `
      <div class="asset-summary-grid">
        ${visibleBreakdownRows.map((row) => {
          const info = classInfo(row.type);
          const share = breakdown.total.currentValue > 0 ? row.currentValue / breakdown.total.currentValue : 0;
          const activity = breakdownActivity.get(row.type) || { buys: 0, sells: 0 };
          return `<details class="asset-summary-card">
            <summary>
              <div class="asset-summary-top">${icon(info.glyph, info.color)}
                <div class="grow"><div class="t">${esc(info.title)}</div><div class="muted small">Asset type</div></div>
                <span class="asset-summary-chevron" aria-hidden="true">⌄</span>
              </div>
              <div class="asset-summary-value"><span class="muted small">Current Value</span><strong class="num">${F.money(row.currentValue)}</strong></div>
              <div class="asset-allocation">
                <div class="asset-allocation-label"><span class="muted small">Portfolio allocation</span><b class="num">${F.pct(share)}</b></div>
                <div class="asset-allocation-track"><i style="width:${Math.min(share * 100, 100)}%;--allocation-color:${info.color}"></i></div>
              </div>
              <div class="asset-summary-metrics">
                <div><span><i aria-hidden="true">↓</i>Total Bought</span><b class="num">${F.money(row.bought)}</b></div>
                <div><span><i aria-hidden="true">↑</i>Total Sold</span><b class="num">${F.money(row.sold)}</b></div>
                <div><span><i aria-hidden="true">€</i>ROI (€)</span><b class="num ${row.roiEur === null ? '' : gainClass(row.roiEur)}">${row.roiEur === null ? 'N/A' : F.signed(row.roiEur)}</b></div>
                <div><span><i aria-hidden="true">%</i>ROI (%)</span><b class="num ${row.roi === null ? '' : gainClass(row.roi)}">${row.roi === null ? 'N/A' : F.pctSigned(row.roi)}</b></div>
              </div>
            </summary>
            <div class="asset-summary-details">
              <span>Transactions <b>${activity.buys} buys · ${activity.sells} sells</b></span>
              <span>Net sale proceeds <b class="num ${gainClass(row.sold - row.sellFees)}">${F.money(row.sold - row.sellFees)}</b></span>
            </div>
          </details>`;
        }).join('')}
      </div>
      ${visibleBreakdownRows.length ? '' : `<p class="muted small">No historical transactions for ${esc(classInfo(ui.breakdownFilter).title)} yet.</p>`}
      ` : '<p class="muted small">No investment transactions yet.</p>'}`;
}

// ---- Views -----------------------------------------------------------------

function renderOverview(p) {
  const { assets, cashTxs } = store.get();
  if (!assets.length && !cashTxs.length) {
    return `<div class="card empty">
      <div class="empty-ico">◔</div>
      <h2>Your portfolio starts here</h2>
      <p class="muted">Add your first transaction to see your value, allocation and performance.</p>
      <button class="btn primary" data-act="add">+ Add a transaction</button>
    </div>`;
  }
  const latestValuation = p.valuations.at(-1);
  const s = p.summary();
  const alloc = p.allocation();
  const sortedAlloc = [...alloc].sort((a, b) => b.share - a.share);
  const cumulativeFees = p.txs.reduce((sum, transaction) => sum + (transaction.fees || 0), 0);
  const allocationColors = new Map();
  let customColorIndex = 0;
  for (const { cls } of alloc) {
    allocationColors.set(cls, ALLOCATION_COLORS[cls] ??
      CUSTOM_ALLOCATION_COLORS[customColorIndex++ % CUSTOM_ALLOCATION_COLORS.length]);
  }
  overviewPortfolioAllocation = {
    total: s.value,
    items: sortedAlloc.map((item) => ({
      assetId: item.cls,
      name: classInfo(item.cls).title,
      value: item.value,
      share: item.share,
      color: allocationColors.get(item.cls),
    })),
  };
  return `
  ${backupBanner()}
  <div class="overview-kpis">
    ${metricCard('Total Invested', F.money(s.invested), '', '↓', '#2062a9')}
    ${metricCard('Total Return', F.signed(s.totalGain), '', '↗', '#57B875', gainClass(s.totalGain))}
    ${metricCard('Total Fees', F.money(cumulativeFees), '', '€', '#E5AE24')}
  </div>

  <section class="hero">
    <div class="portfolio-heading">
      <div>
        <div class="muted" id="hero-label">Portfolio value</div>
        <div class="hero-v" id="hero-value">${F.money(s.value)}</div>
        <div class="wallet-value-date muted small">
          <span>Last Update:</span>
          <b>${latestValuation ? F.date(latestValuation.date) : 'No wallet value recorded'}</b>
        </div>
      </div>
      <div class="portfolio-chips">
        <div class="chip ${gainClass(s.totalGain)}" id="hero-return-chip">Return ${F.signed(s.totalGain)}   (${F.pctSigned(s.ret)})</div>
        <div class="chip ${gainClass(p.cashBalance())}" id="hero-cash-chip">Cash ${F.money(p.cashBalance())}</div>
      </div>
    </div>
    ${s.hasValuation ? '' : '<p class="muted small" style="margin-top:8px">Update Wallet Valuation to record current values.</p>'}
    ${valuationFreshnessNote(p)}
    <div id="hero-chart" class="chart"></div>
    <div class="legend small muted"><span><i style="background:#18864B"></i>Wallet value</span><span><i class="dash"></i>Net contributions</span></div>
    ${rangePicker(ui.heroRange, 'hr', ['1M', '3M', '6M', '1Y', 'YTD', 'All'])}
  </section>

  <div class="overview-grid">
    <section class="card">
      <div class="head"><h3>Portfolio Allocation</h3></div>
      ${sortedAlloc.length ? '<div id="portfolio-allocation-chart" class="alloc"></div>' : `<p class="muted small">${assets.length
        ? 'Record a wallet valuation for all asset types to see allocation.'
        : 'Cash is tracked separately. Add an investment to see allocation.'}</p>`}
    </section>

    <section id="portfolio-breakdown" class="card">${renderPortfolioBreakdown(p)}</section>
  </div>
  `;
}

function filteredTxs(p) {
  const q = ui.search.trim().toLowerCase();
  const byId = new Map(store.get().assets.map((a) => [a.id, a]));
  return [...p.txs]
    .reverse()
    .filter((t) => (ui.filter === 'all' || t.kind === ui.filter) &&
      (!q || `${byId.get(t.assetId)?.name || ''} ${byId.get(t.assetId)?.cls || ''} ${t.note || ''}`.toLowerCase().includes(q)))
    .map((t) => ({ t, a: byId.get(t.assetId) }));
}

function activityList(p) {
  const query = ui.search.trim().toLowerCase();
  const rows = [
    ...filteredTxs(p).map(({ t, a }) => ({ date: t.date, html: txRow(t, a) })),
    ...store.get().cashTxs
      .filter((transaction) => ui.filter === 'all' || transaction.kind === ui.filter)
      .filter((transaction) => !query ||
        `cash ${transaction.kind} ${transaction.note || ''}`.toLowerCase().includes(query))
      .map((transaction) => ({ date: transaction.date, html: cashRow(transaction) })),
  ]
    .filter(({ date }) => (!ui.activityFrom || date >= ui.activityFrom) &&
      (!ui.activityTo || date <= ui.activityTo))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!rows.length) {
    const hasActivity = store.get().txs.length || store.get().cashTxs.length;
    return `<div class="card empty small"><p class="muted">${hasActivity ? 'No activity matches your filters.' : 'No activity yet. Tap + to record your first one.'}</p></div>`;
  }
  const groups = new Map();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.entries()]
    .map(([key, list]) => `<section class="activity-month">
      <h4 class="month">${F.month(new Date(key + '-01T12:00:00'))}</h4>
      <div class="card list">${list.map((row) => row.html).join('')}</div>
    </section>`)
    .join('');
}

function refreshActivityList() {
  const list = $('#activity-list');
  if (!list) return;
  const { assets, txs, valuations, cashTxs } = store.get();
  list.innerHTML = activityList(new Portfolio(assets, txs, valuations, cashTxs));
}

function updateActivityDateFilter(target) {
  if (target.id === 'activity-from') ui.activityFrom = target.value;
  else ui.activityTo = target.value;
  const clear = $('[data-clear-activity-dates]');
  if (clear) clear.disabled = !ui.activityFrom && !ui.activityTo;
  refreshActivityList();
}

function renderActivity(p) {
  const chips = [
    ['all', 'All'],
    ['buy', KINDS.buy.title],
    ['sell', KINDS.sell.title],
    ['deposit', 'Deposit'],
    ['withdraw', 'Withdrawal'],
  ]
    .map(([key, title]) => `<button class="pill ${ui.filter === key ? 'on' : ''}" aria-pressed="${ui.filter === key}" data-filter="${key}">${title}</button>`)
    .join('');
  return `
    <input id="search" class="search" type="search" placeholder="Search an asset" value="${esc(ui.search)}" autocomplete="off" />
    <div class="pills">${chips}</div>
    <div class="activity-date-filter">
      <input class="field" type="date" id="activity-from" aria-label="Start date" value="${esc(ui.activityFrom)}" />
      <span class="activity-date-to">To</span>
      <input class="field" type="date" id="activity-to" aria-label="End date" value="${esc(ui.activityTo)}" />
      <button class="btn activity-date-clear" type="button" data-clear-activity-dates ${ui.activityFrom || ui.activityTo ? '' : 'disabled'}>Clear</button>
    </div>
    <div id="activity-list">${activityList(p)}</div>`;
}

function renderAnalytics(p) {
  if (!store.get().assets.length && !store.get().cashTxs.length) {
    return `<div class="card empty"><div class="empty-ico">▥</div><h2>No data yet</h2><p class="muted">Add transactions to unlock analytics.</p></div>`;
  }
  const typePerformance = assetTypePerformance(p.assets, p.txs, p.valuesAt());
  const returnChart = (metric) => {
    if (!typePerformance.length) return '<p class="muted small">No buy or sell transactions yet.</p>';
    const maxReturn = Math.max(0, ...typePerformance.map((item) =>
      item[metric] === null ? 0 : Math.abs(item[metric]))) || 1;
    return typePerformance.map((performance) => {
      const typeTitle = classInfo(performance.type).title;
      const result = performance[metric];
      const valueLabel = result === null ? 'N/A' : F.pctSigned(result);
      const tooltip = `${typeTitle} | Return: ${valueLabel} | Total invested: ${F.money(performance.invested)} | Total sold: ${F.money(performance.sold)} | Current value: ${performance.currentValue === null ? 'N/A' : F.money(performance.currentValue)}`;
      const width = result === null ? 0 : (Math.abs(result) / maxReturn) * 50;
      const left = result >= 0 ? 50 : 50 - width;
      return `<div class="perf" title="${esc(tooltip)}" tabindex="0" role="img" aria-label="${esc(tooltip)}">
        <div class="small perf-name">${esc(typeTitle)}</div>
        <div class="perf-track"><i class="zero" style="left:50%"></i>
          ${result === null ? '' : `<b class="${result >= 0 ? 'bg-pos' : 'bg-neg'}" style="left:${left}%;width:${Math.max(width, 0.8)}%"></b>`}</div>
        <div class="small num bold ${result === null ? '' : gainClass(result)} perf-val">${valueLabel}</div>
      </div>`;
    }).join('')
  };

  return `
  <div class="analytics-grid">
    <section class="card">
      <h3>Total Return by Asset Type (ROI) <span class="formula-info">
        <button class="formula-info-trigger" type="button" data-formula-info-toggle aria-label="Total Return by Asset Type formula" aria-expanded="false" aria-describedby="asset-roi-formula">ⓘ</button>
        <span class="formula-tooltip" id="asset-roi-formula" role="tooltip">ROI = (Current Value − Total Invested) ÷ Total Invested × 100%.</span>
      </span></h3>
      <p class="muted small">Includes realized sales and the current value of active holdings.</p>
      ${returnChart('totalReturn')}
    </section>

    <section class="card">
      <h3>Annualized Return by Asset Type (XIRR) <span class="formula-info formula-info-right">
        <button class="formula-info-trigger" type="button" data-formula-info-toggle aria-label="Annualized Return by Asset Type formula" aria-expanded="false" aria-describedby="asset-xirr-formula">ⓘ</button>
        <span class="formula-tooltip" id="asset-xirr-formula" role="tooltip">XIRR solves Σ[Cash Flowᵢ ÷ (1 + r)^((Dateᵢ − Start Date)/365)] = 0.</span>
      </span></h3>
      <p class="muted small">XIRR using dated purchases, sales, fees, and current holdings.</p>
      ${returnChart('annualizedReturn')}
    </section>

    <section class="card">
      <div class="head"><div><h3>Monthly Cash Flow</h3><div class="muted small">Cash deposits and withdrawals</div></div><span id="cash-flow-period" class="muted small">Last 12 months</span></div>
      <div class="activity-date-filter cash-flow-date-filter">
        <input class="field" type="date" id="cash-flow-from" aria-label="Cash flow start date" max="${isoDay()}" value="${esc(ui.cashFlowFrom)}" />
        <span class="activity-date-to">To</span>
        <input class="field" type="date" id="cash-flow-to" aria-label="Cash flow end date" max="${isoDay()}" value="${esc(ui.cashFlowTo)}" />
        <button class="btn activity-date-clear" type="button" data-clear-cash-flow-dates ${ui.cashFlowFrom || ui.cashFlowTo ? '' : 'disabled'}>Clear</button>
      </div>
      <div id="cash-flow-chart" class="chart"></div>
    </section>

    <section class="card">
      <div class="head">
        <div>
          <h3>Monthly Return <span class="formula-info formula-info-right">
            <button class="formula-info-trigger" type="button" data-formula-info-toggle aria-label="Monthly Return formula" aria-expanded="false" aria-describedby="monthly-return-formula">ⓘ</button>
            <span class="formula-tooltip" id="monthly-return-formula" role="tooltip">Monthly Return = Current Cumulative Gain - Previous Month Cumulative Gain (€)</span>
          </span></h3>
          <div class="muted small">Monthly change in cumulative investment gain (€)</div>
        </div>
        <span id="monthly-return-period" class="muted small">Last 12 months</span>
      </div>
      <div class="activity-date-filter cash-flow-date-filter">
        <input class="field" type="date" id="monthly-return-from" aria-label="Monthly return start date" max="${isoDay()}" value="${esc(ui.monthlyReturnFrom)}" />
        <span class="activity-date-to">To</span>
        <input class="field" type="date" id="monthly-return-to" aria-label="Monthly return end date" max="${isoDay()}" value="${esc(ui.monthlyReturnTo)}" />
        <button class="btn activity-date-clear" type="button" data-clear-monthly-return-dates ${ui.monthlyReturnFrom || ui.monthlyReturnTo ? '' : 'disabled'}>Clear</button>
      </div>
      <div id="monthly-return-chart" class="chart"></div>
    </section>

    <section class="card">
      <div class="head">
        <div>
          <h3>Monthly Cumulative Gain <span class="formula-info">
            <button class="formula-info-trigger" type="button" data-formula-info-toggle aria-label="Monthly Cumulative Gain formula" aria-expanded="false" aria-describedby="monthly-cumulative-gain-formula">ⓘ</button>
            <span class="formula-tooltip" id="monthly-cumulative-gain-formula" role="tooltip">Cumulative Gain = (Wallet Valuation + Cash Balance) − Total Invested (€)</span>
          </span></h3>
          <div class="muted small">Cumulative portfolio gain at each recorded month-end (€)</div>
        </div>
        <span id="monthly-cumulative-gain-period" class="muted small">Last 12 months</span>
      </div>
      <div class="activity-date-filter cash-flow-date-filter">
        <input class="field" type="date" id="monthly-cumulative-gain-from" aria-label="Monthly cumulative gain start date" max="${isoDay()}" value="${esc(ui.monthlyCumulativeGainFrom)}" />
        <span class="activity-date-to">To</span>
        <input class="field" type="date" id="monthly-cumulative-gain-to" aria-label="Monthly cumulative gain end date" max="${isoDay()}" value="${esc(ui.monthlyCumulativeGainTo)}" />
        <button class="btn activity-date-clear" type="button" data-clear-monthly-cumulative-gain-dates ${ui.monthlyCumulativeGainFrom || ui.monthlyCumulativeGainTo ? '' : 'disabled'}>Clear</button>
      </div>
      <div id="monthly-cumulative-gain-chart" class="chart"></div>
    </section>
  </div>`;
}

const DAY_MS = 864e5;
const standalone = () => !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
let persisted = null;

function lastSafeCopy() {
  const st = store.get().settings;
  return Math.max(st.lastBackupAt || 0, neon.state.authenticated ? st.lastNeonSyncAt || 0 : 0);
}

function backupBanner() {
  if (neon.state.kind === 'conflict') {
    return `<div class="card banner">
      <div class="grow"><div class="t" style="white-space:normal">Choose which portfolio to keep</div>
      <div class="muted small">${esc(neon.state.msg)}</div></div>
      <div class="btns"><button class="btn" data-act="neon-cloud">Neon copy</button><button class="btn danger" data-act="neon-device">This device</button></div>
    </div>`;
  }
  const last = lastSafeCopy();
  if (!store.hasData() || Date.now() - last < 7 * DAY_MS) return '';
  return `<div class="card banner">
    <div class="grow"><div class="t" style="white-space:normal">Your data is only on this device</div>
    <div class="muted small">${last ? `Last backup: ${F.date(new Date(last))}.` : 'No database backup yet.'} Connect to Neon to keep your portfolio synchronized and backed up.</div></div>
    <button class="btn small-btn" data-act="goto-settings">Set up</button>
  </div>`;
}

function syncLine() {
  const st = neon.state;
  const time = st.at ? new Date(st.at).toLocaleString(navigator.language, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  if (st.kind === 'syncing') return `<span class="muted">${esc(st.msg || 'Syncing…')}</span>`;
  if (st.kind === 'ok') return `<span class="pos">● Synced :</span> <span class="muted">${esc(time)}</span>`;
  if (st.kind === 'off') return `<span class="muted">${esc(st.msg || 'Not connected')}</span>`;
  return `<span class="warn">● ${esc(st.msg || 'Not synced')}</span>`;
}

function renderSettings() {
  const { settings } = store.get();
  const lastBackup = settings.lastBackupAt ? F.date(new Date(settings.lastBackupAt)) : 'never';

  const installed = standalone();
  const storageLine = persisted === true ? '<span class="pos">● Persistent storage granted</span>'
    : persisted === false ? '<span class="warn">● Browser may clear this data if space runs low</span>'
    : '<span class="muted">Persistent storage: unknown</span>';

  return `
  <section class="card">
    <h3>Neon database</h3>
    <p class="muted small" style="margin-bottom:12px">Your portfolio is synchronized.</p>
    <div class="small" id="sync-line" style="margin-bottom:12px">${syncLine()}</div>
    ${neon.state.kind === 'conflict' ? `<p class="warn small" style="margin-bottom:12px">${esc(neon.state.msg)}</p>
      <div class="btns"><button class="btn" data-act="neon-cloud">Load Neon copy</button><button class="btn danger" data-act="neon-device">Replace Neon with this device</button></div>` :
      `<div class="btns"><button class="btn" data-act="neon-sync">Sync now</button><button class="btn danger" data-act="neon-logout">Log out</button></div>`}
  </section>
  <section class="card">
    <h3>Local backup</h3>
    <p class="muted small" style="margin-bottom:12px">Export a JSON copy for safekeeping or import a backup. Last export: ${lastBackup}.</p>
    <div class="btns"><button class="btn" data-act="export">Export JSON</button><button class="btn" data-act="import">Import JSON</button></div>
    <input type="file" id="import-file" accept="application/json,.json" hidden />
  </section>
  <section class="card">
    <h3>Storage protection</h3>
    <div class="small" style="display:flex;flex-direction:column;gap:6px">
      <div>${installed ? '<span class="pos">● Installed on Home Screen</span>' : '<span class="warn">● Not installed: Safari may erase browser data after a week unused. Add to Home Screen.</span>'}</div>
      <div>${storageLine}</div>
    </div>
    <p class="muted small" style="margin-top:10px">Even so, no browser guarantees permanent storage. Keep Neon synchronization enabled and export a separate copy regularly.</p>
  </section>
  <section class="card">
    <h3>Currency</h3>
    <p class="muted small">All transactions, fees, and wallet valuations are recorded in EUR (€).</p>
  </section>
  <section class="card">
    <h3>Install</h3>
    ${deferredInstall ? '<button class="btn primary" data-act="install">Install InvestTrack</button>' : ''}
    <p class="muted small">iPhone: Safari → Share → <b>Add to Home Screen</b>.</p>
  </section>`;
}

function passwordToggleIcon(visible) {
  return visible
    ? `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8"/>
        <path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a15.7 15.7 0 0 1-3.1 3.8M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.7 10.7 0 0 0 2.1-.2"/>
      </svg>`
    : `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/>
        <circle cx="12" cy="12" r="3"/>
      </svg>`;
}

function renderLogin() {
  const status = neon.state.kind === 'error'
    ? `<p class="warn small" role="alert">${esc(neon.state.msg)}</p>`
    : `<p class="muted small">${neon.state.ready ? 'Enter your private app password to load your portfolio.' : esc(neon.state.msg)}</p>`;
  return `<section class="card empty">
    <div class="empty-ico">◔</div>
    <h2>Connect to InvestTrack</h2>
    <form id="login-form" class="login-form" novalidate>
      <label class="lbl" for="app-password">App password</label>
      <div class="password-field">
        <input id="app-password" class="field" type="password" autocomplete="current-password" maxlength="256" />
        <button type="button" class="password-toggle" data-act="toggle-login-password"
          aria-label="Show password" aria-pressed="false">
          ${passwordToggleIcon(false)}
        </button>
      </div>
      <button type="submit" class="btn primary" ${neon.state.ready ? '' : 'disabled'}>Login</button>
    </form>
    ${status}
    ${store.hasData() ? '<p class="muted small">This device has a local portfolio copy. It will be preserved and offered for import if the Neon database is empty.</p>' : ''}
  </section>`;
}

// ---- Rendering -------------------------------------------------------------

const TITLES = { overview: 'InvestTrack', activity: 'Activity', analytics: 'Analytics', settings: 'Settings' };
let chartWidthSignature = '';

function getChartWidthSignature() {
  return [...view.querySelectorAll('.chart')]
    .map((chart) => `${chart.id}:${chart.clientWidth}`)
    .join('|');
}

function render() {
  const signedIn = neon.state.authenticated;
  setActionMenu(false);
  view.classList.toggle('wide', signedIn && ui.tab !== 'settings');
  $('.tabbar').hidden = !signedIn;
  document.querySelectorAll('[data-tab]').forEach((button) => { button.hidden = !signedIn; });
  $('#gear').hidden = !signedIn || ui.tab === 'settings';
  $('#action-menu-toggle').hidden = !signedIn || ui.tab === 'settings';
  if (!signedIn) {
    $('#title').textContent = 'InvestTrack';
    view.innerHTML = renderLogin();
    return;
  }

  const { assets, txs, valuations } = store.get();
  const p = new Portfolio(assets, txs, valuations, store.get().cashTxs);
  $('#title').textContent = TITLES[ui.tab];
  document.querySelectorAll('[data-tab]').forEach((b) => {
    const on = b.dataset.tab === ui.tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-current', on ? 'page' : 'false');
  });
  $('#gear').hidden = ui.tab === 'settings';
  $('#action-menu-toggle').hidden = ui.tab === 'settings';

  const portfolioChart = ui.tab === 'overview' ? $('#portfolio-allocation-chart') : null;
  view.innerHTML =
    ui.tab === 'overview' ? renderOverview(p)
    : ui.tab === 'activity' ? renderActivity(p)
    : ui.tab === 'analytics' ? renderAnalytics(p)
    : renderSettings();

  const replacementChart = $('#portfolio-allocation-chart');
  if (portfolioChart && replacementChart) replacementChart.replaceWith(portfolioChart);
  drawCharts(p);
}

function drawCharts(p) {
  const hero = $('#hero-chart');
  if (hero) {
    const s = p.summary();
    const label = $('#hero-label'), value = $('#hero-value');
    const returnChip = $('#hero-return-chip');
    const cashChip = $('#hero-cash-chip');
    lineChart(hero, p.series(ui.heroRange), {
      height: 170,
      fmtX: (timestamp) => F.date(new Date(timestamp)),
      fmtY: F.money,
      onHover: (pt) => {
        label.textContent = pt
          ? `${F.date(new Date(pt.t))} - Total Invested: ${F.money(pt.i)}`
          : 'Portfolio value';
        value.textContent = F.money(pt ? pt.v : s.value);
        const totalGain = pt ? pt.gain : s.totalGain;
        const returnRate = pt ? pt.ret : s.ret;
        const cash = pt ? pt.cash : p.cashBalance();
        returnChip.textContent = pt && totalGain === null
          ? 'Return N/A'
          : `Return ${F.signed(totalGain)}   (${F.pctSigned(returnRate)})`;
        returnChip.className = `chip ${gainClass(totalGain)}`;
        cashChip.textContent = `Cash ${F.money(cash)}`;
        cashChip.className = `chip ${gainClass(cash)}`;
      },
    });
  }
  const portfolioChart = $('#portfolio-allocation-chart');
  if (portfolioChart) {
    const { items, total } = overviewPortfolioAllocation;
    const renderKey = JSON.stringify([
      total,
      F.money(total),
      items.map((item) => [
        item.assetId, item.name, item.value, item.share, item.color,
        F.money(item.value), F.pct(item.share),
      ]),
      ui.portfolioAsset,
    ]);
    if (portfolioChart.dataset.renderKey !== renderKey) {
      interactiveDonut(portfolioChart, items, {
        total,
        selectedId: ui.portfolioAsset,
        fmtMoney: F.money,
        fmtPercent: F.pct,
        chartLabel: 'Portfolio allocation by asset type',
        onSelect: (assetType) => { ui.portfolioAsset = assetType; },
      });
      portfolioChart.dataset.renderKey = renderKey;
    }
  }
  drawMonthlyReturnChart(p);
  drawMonthlyCumulativeGainChart(p);
  drawCashFlowChart(p.cashTxs);
  chartWidthSignature = getChartWidthSignature();
}

function drawCashFlowChart(cashTxs) {
  const cashFlow = $('#cash-flow-chart');
  if (!cashFlow) return;
  const months = monthlyCashFlow(cashTxs, {
    from: ui.cashFlowFrom,
    to: ui.cashFlowTo,
  });
  const invalidRange = ui.cashFlowFrom && ui.cashFlowTo && ui.cashFlowFrom > ui.cashFlowTo;
  const singleDay = (ui.cashFlowFrom || ui.cashFlowTo) &&
    (!ui.cashFlowFrom || !ui.cashFlowTo || ui.cashFlowFrom === ui.cashFlowTo);
  const defaultRange = (!ui.cashFlowFrom && !ui.cashFlowTo) ||
    (ui.cashFlowFrom === initialDateRange.from && ui.cashFlowTo === initialDateRange.to);
  const period = $('#cash-flow-period');
  if (period) {
    period.textContent = invalidRange ? 'Invalid date range'
      : defaultRange ? 'Last 12 months'
        : singleDay ? '1 day'
          : `${months.length} month${months.length === 1 ? '' : 's'}`;
  }
  const hasActivity = months.some((month) => month.hasActivity);
  monthlyBars(cashFlow, (invalidRange ? [] : months).map((month) => ({
    label: F.monthNarrow(month.month),
    monthLabel: F.month(month.month),
    seriesSlots: 2,
    series: [
      { key: 'deposits', label: 'Deposits', value: month.deposits },
      ...(month.withdrawals === null ? [] : [
        { key: 'withdrawals', label: 'Withdrawals', value: month.withdrawals, color: 'negative' },
      ]),
    ],
  })), {
    fmtY: F.compact,
    fmtValue: F.money,
    ariaLabel: 'Monthly cash deposits and withdrawals',
    emptyText: invalidRange
      ? 'Start date must be on or before end date.'
      : 'No cash activity in this period',
    emptyWhenZero: !hasActivity,
  });
}

function drawMonthlyReturnChart(p) {
  const chart = $('#monthly-return-chart');
  if (!chart) return;

  const { monthlyReturnFrom: from, monthlyReturnTo: to } = ui;
  const invalidRange = from && to && from > to;
  const singleDay = (from || to) && (!from || !to || from === to);
  const defaultRange = (!from && !to) ||
    (from === initialDateRange.from && to === initialDateRange.to);
  const items = invalidRange ? [] : monthlyReturnItems(p, from, to);
  const period = $('#monthly-return-period');
  if (period) {
    period.textContent = invalidRange ? 'Invalid date range'
      : defaultRange ? 'Last 12 months'
        : singleDay ? '1 day'
          : `${items.length} month${items.length === 1 ? '' : 's'}`;
  }
  monthlyBars(chart, items.map((item) => ({
    label: item.label,
    monthLabel: item.monthLabel,
    series: [{ key: 'return', label: 'Monthly Return', value: item.v }],
  })), {
    fmtY: F.compact,
    fmtValue: F.money,
    ariaLabel: 'Monthly Return',
    emptyText: invalidRange
      ? 'Start date must be on or before end date.'
      : 'No monthly return data for this period',
    hoverTooltip: true,
  });
}

function drawMonthlyCumulativeGainChart(p) {
  const chart = $('#monthly-cumulative-gain-chart');
  if (!chart) return;

  const { monthlyCumulativeGainFrom: from, monthlyCumulativeGainTo: to } = ui;
  const invalidRange = from && to && from > to;
  const singleDay = (from || to) && (!from || !to || from === to);
  const defaultRange = (!from && !to) ||
    (from === initialDateRange.from && to === initialDateRange.to);
  const items = invalidRange ? [] : monthlyCumulativeGainItems(p, from, to);
  const period = $('#monthly-cumulative-gain-period');
  if (period) {
    period.textContent = invalidRange ? 'Invalid date range'
      : defaultRange ? 'Last 12 months'
        : singleDay ? '1 day'
          : `${items.length} month${items.length === 1 ? '' : 's'}`;
  }
  monthlyBars(chart, items.map((item) => ({
    label: item.label,
    monthLabel: item.monthLabel,
    series: [{ key: 'cumulative-gain', label: 'Cumulative Gain', value: item.v }],
  })), {
    fmtY: F.compact,
    fmtValue: F.money,
    ariaLabel: 'Monthly cumulative gain',
    emptyText: invalidRange
      ? 'Start date must be on or before end date.'
      : 'No cumulative gain data for this period',
    hoverTooltip: true,
  });
}

// ---- Transaction sheet ------------------------------------------------------

const parseNum = (s) => {
  const n = Number(String(s).trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const validNum = (s) => {
  const raw = String(s).trim().replace(/\s/g, '').replace(',', '.');
  return raw !== '' && Number.isFinite(Number(raw)) && Number(raw) >= 0;
};

function openSheet(tx = null) {
  const data = store.get();
  const types = [...new Set([...Object.keys(CLASSES), ...assetTypes(data.assets)])];
  const txAsset = tx ? data.assets.find((asset) => asset.id === tx.assetId) : null;
  const lastTx = data.txs[data.txs.length - 1];
  const lastTxAsset = data.assets.find((asset) => asset.id === lastTx?.assetId);
  const f = {
    kind: tx?.kind ?? 'buy',
    cls: txAsset?.cls || lastTxAsset?.cls || 'stocks',
    assetId: tx?.assetId ?? lastTxAsset?.id ?? data.assets.find((asset) => asset.cls === 'stocks')?.id ?? '__new',
    date: tx?.date ?? isoDay(),
  };
  const netPurchasedAmount = (assetId, txs = data.txs) => txs.reduce((sum, transaction) => {
    if (transaction.assetId !== assetId || transaction.date > isoDay()) return sum;
    return sum + (transaction.kind === 'buy' ? transaction.amount : -transaction.amount);
  }, 0);
  const heldAssets = () => data.assets.filter((asset) =>
    asset.isActive !== false && netPurchasedAmount(asset.id) > 0);
  const assetsForType = (cls, kind = f.kind) => data.assets.filter((asset) =>
    asset.cls === cls && (kind !== 'sell' ||
      ((asset.isActive !== false || asset.id === tx?.assetId) &&
        (tx || netPurchasedAmount(asset.id) > 0))));
  const typesForKind = (kind) => {
    if (kind !== 'sell') return types;
    if (tx) return txAsset ? [txAsset.cls] : [];
    return [...new Set(heldAssets().map((asset) => asset.cls))];
  };
  const typeOptions = (kind, selectedType) => {
    const availableTypes = typesForKind(kind);
    return `${availableTypes.map((type) => `<option value="${esc(type)}" ${type === selectedType ? 'selected' : ''}>${esc(classInfo(type).title)}</option>`).join('')}
      ${kind === 'buy' && !tx ? '<option value="__custom">+ Add custom asset type…</option>' : ''}
      ${kind === 'sell' && !availableTypes.length ? '<option value="" selected disabled>No assets available to sell</option>' : ''}`;
  };
  const assetOptions = (cls, selectedId, kind = f.kind) => {
    const availableAssets = assetsForType(cls, kind);
    const selected = availableAssets.some((asset) => asset.id === selectedId)
      ? selectedId
      : availableAssets[0]?.id ?? (kind === 'buy' && !tx ? '__new' : '');
    return `${availableAssets.map((asset) => `<option value="${esc(asset.id)}" ${asset.id === selected ? 'selected' : ''}>${esc(asset.name)}</option>`).join('')}
      ${kind === 'buy' && !tx ? `<option value="__new" ${selected === '__new' ? 'selected' : ''}>+ Add a new asset name…</option>` : ''}
      ${kind === 'sell' && !availableAssets.length ? '<option value="" selected disabled>No assets available to sell</option>' : ''}`;
  };
  const initialCls = f.cls;
  const initialAsset = data.assets.find((asset) => asset.id === f.assetId);
  const initialAssetId = initialAsset?.cls === initialCls ? initialAsset.id : f.kind === 'buy' && !tx ? '__new' : '';
  let addingAsset = !tx && f.kind === 'buy' && initialAssetId === '__new';

  sheetRoot.innerHTML = `
  <div class="scrim" data-close></div>
  <form class="sheet" id="tx-form" novalidate role="dialog" aria-modal="true" aria-label="${tx ? 'Edit transaction' : 'New transaction'}">
    <div class="sheet-head">
      <b>${tx ? 'Edit transaction' : 'New transaction'}</b>
    </div>
    <div class="sheet-body">
      <div class="seg" id="kind-seg">${Object.entries(KINDS).map(([k, v]) => `<button type="button" data-kind="${k}" class="${k === f.kind ? 'on' : ''}">${v.title}</button>`).join('')}</div>

      <label class="lbl" for="cls">Asset Type</label>
      <select id="cls" class="field" ${tx ? 'disabled' : ''}>
        ${typeOptions(f.kind, initialCls)}
      </select>
      <input id="custom-type" class="field" placeholder="Custom asset type" maxlength="40" autocomplete="off" hidden />
      <label id="asset-name-label" class="lbl" for="asset-select">Name</label>
      <select id="asset-select" class="field" ${tx ? 'disabled' : ''}>${assetOptions(initialCls, initialAssetId)}</select>
      <input id="asset-new-name" class="field" placeholder="New asset name" maxlength="60" autocomplete="off" aria-label="New asset name" ${addingAsset ? '' : 'hidden'} />
      <p id="asset-name-warning" class="warn small" hidden></p>
      <p id="sell-empty" class="muted small" hidden>No assets are currently available to sell. Add a Buy transaction first.</p>
      <label id="sell-entire-row" class="check-row" hidden>
        <input id="sell-entire" type="checkbox" />
        <span>Sell Entire Asset</span>
      </label>
      <label class="lbl" for="amount">Amount (€)</label>
      <input id="amount" class="field" inputmode="decimal" placeholder="0.00" autocomplete="off" />
      <div class="two">
        <div><label class="lbl" for="fees">Fees (€)</label><input id="fees" class="field" inputmode="decimal" placeholder="0.00" autocomplete="off" /></div>
        <div><label class="lbl">Date</label><input id="date" class="field" type="date" max="${isoDay()}" value="${f.date}" /></div>
      </div>
      <div id="total" class="total" hidden><span class="muted">Net cash flow</span><b id="total-v" class="num"></b></div>
      <p id="cash-ledger-warning" class="warn small" role="alert" hidden></p>
      ${tx ? '<button type="button" class="btn danger wide" id="del">Delete transaction</button>' : ''}
      <div class="sheet-actions">
        <button type="button" class="btn danger" data-close>Cancel</button>
        <button type="submit" class="btn primary" id="save" disabled>Save</button>
      </div>
    </div>
  </form>`;

  const form = $('#tx-form');
  const g = (id) => $('#' + id, form);

  if (tx) {
    g('amount').value = String(tx.amount);
    g('fees').value = tx.fees ? String(tx.fees) : '';
  }

  function sync() {
    const customType = !tx && g('cls').value === '__custom';
    g('custom-type').hidden = !customType;
    const cls = customType ? g('custom-type').value.trim() : g('cls').value;
    const selectedAsset = data.assets.find((asset) => asset.id === g('asset-select').value && asset.cls === cls);
    const amountText = g('amount').value.trim();
    const feeText = g('fees').value.trim();
    const amount = parseNum(amountText);
    const fees = parseNum(feeText);
    const amountOk = amountText !== '' && amount > 0;
    const feesOk = feeText === '' || validNum(feeText);
    const name = addingAsset ? g('asset-new-name').value.trim() : selectedAsset?.name ?? '';
    const conflictingName = addingAsset && data.assets.find((asset) =>
      asset.name.toLowerCase() === name.toLowerCase() && asset.cls !== cls);
    g('asset-name-warning').hidden = !conflictingName;
    g('asset-name-warning').textContent = conflictingName
      ? 'Asset names must be unique across all asset types.'
      : '';
    g('asset-new-name').hidden = !addingAsset;
    g('asset-name-label').htmlFor = addingAsset ? 'asset-new-name' : 'asset-select';
    const sellAssetAvailable = tx
      ? f.kind === tx.kind || netPurchasedAmount(tx.assetId, data.txs.filter((transaction) => transaction.id !== tx.id)) > 0
      : !!selectedAsset && assetsForType(cls).some((asset) => asset.id === selectedAsset.id);
    const assetOk = !!name && !!cls && (addingAsset
      ? !tx && f.kind === 'buy'
      : !!selectedAsset && (f.kind !== 'sell' || sellAssetAvailable)) && !conflictingName;
    const transactionForLedger = {
      kind: f.kind,
      amount,
      fees,
      date: g('date').value,
    };
    const otherTransactions = data.txs.filter((transaction) => transaction.id !== tx?.id);
    const cashLedgerOk = !amountOk || !feesOk || !g('date').value ||
      cashLedgerValid(data.cashTxs, [...otherTransactions, transactionForLedger], transactionForLedger.date);
    const cashWarning = g('cash-ledger-warning');
    cashWarning.hidden = !amountOk || !feesOk || !g('date').value || cashLedgerOk;
    cashWarning.textContent = f.kind === 'buy'
      ? 'This purchase would make cash negative. Record the cash deposit first, using its original date.'
      : 'This transaction would make cash negative. Check the cash history.';
    g('sell-empty').hidden = tx || f.kind !== 'sell' || heldAssets().length > 0;
    g('sell-entire-row').hidden = f.kind !== 'sell';
    g('total').hidden = !amountOk;
    g('total-v').textContent = F.money(amount + (f.kind === 'buy' ? fees : -fees));
    g('save').disabled = !(assetOk && amountOk && feesOk && !!g('date').value && cashLedgerOk);
  }

  form.addEventListener('input', sync);
  g('asset-select').addEventListener('change', () => {
    addingAsset = !tx && f.kind === 'buy' && g('asset-select').value === '__new';
    g('asset-new-name').value = '';
    sync();
    if (addingAsset) g('asset-new-name').focus();
  });
  g('cls').addEventListener('change', () => {
    const cls = g('cls').value;
    const selectedId = assetsForType(cls)[0]?.id ?? (f.kind === 'buy' ? '__new' : '');
    g('asset-select').innerHTML = assetOptions(cls, selectedId);
    g('asset-select').value = selectedId;
    addingAsset = !tx && f.kind === 'buy' && selectedId === '__new';
    g('asset-new-name').value = '';
    sync();
  });
  g('kind-seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    const previousType = g('cls').value;
    const previousName = addingAsset
      ? g('asset-new-name').value.trim()
      : data.assets.find((asset) => asset.id === g('asset-select').value)?.name ?? '';
    f.kind = b.dataset.kind;
    g('sell-entire').checked = false;
    addingAsset = false;
    g('kind-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    const availableTypes = typesForKind(f.kind);
    const selectedType = availableTypes.includes(previousType)
      ? previousType
      : f.kind === 'buy' && types.includes('stocks') ? 'stocks' : availableTypes[0] ?? '';
    g('cls').innerHTML = typeOptions(f.kind, selectedType);
    g('cls').value = selectedType;
    const availableAssets = assetsForType(selectedType);
    const selectedAsset = availableAssets.find((asset) => asset.name.toLowerCase() === previousName.toLowerCase())
      ?? availableAssets[0];
    const selectedId = selectedAsset?.id ?? (f.kind === 'buy' ? '__new' : '');
    g('asset-select').innerHTML = assetOptions(selectedType, selectedId);
    g('asset-select').value = selectedId;
    addingAsset = f.kind === 'buy' && selectedId === '__new';
    g('asset-new-name').value = '';
    sync();
  });

  const close = () => {
    sheetRoot.innerHTML = '';
    document.body.classList.remove('modal');
    document.removeEventListener('keydown', onEscape);
  };
  form.parentElement.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  const onEscape = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onEscape);

  g('del')?.addEventListener('click', () => {
    if (!confirm('Delete this transaction?')) return;
    const d = store.get();
    const remainingTransactions = d.txs.filter((t) => t.id !== tx.id);
    if (!cashLedgerValid(d.cashTxs, remainingTransactions)) {
      alert('Deleting this transaction would make the cash balance negative. Add or correct a cash deposit first.');
      return;
    }
    d.txs = remainingTransactions;
    d.assets = d.assets.filter((a) => d.txs.some((t) => t.assetId === a.id));
    store.save();
    close();
    render();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (g('save').disabled) return;
    const d = store.get();
    if (tx && f.kind === 'sell' && tx.kind !== 'sell' &&
      netPurchasedAmount(tx.assetId, d.txs.filter((transaction) => transaction.id !== tx.id)) <= 0) return;
    let assetId = tx?.assetId;
    if (!tx) {
      const selectedType = g('cls').value;
      const cls = selectedType === '__custom' ? g('custom-type').value.trim() : selectedType;
      const name = addingAsset
        ? g('asset-new-name').value.trim()
        : d.assets.find((asset) => asset.id === g('asset-select').value)?.name ?? '';
      const existingAsset = d.assets.find((asset) =>
        asset.name.toLowerCase() === name.toLowerCase() &&
        (f.kind !== 'sell' ||
          (asset.cls === cls && asset.isActive !== false && netPurchasedAmount(asset.id, d.txs) > 0)));
      if (f.kind === 'sell' && !existingAsset) return;
      if (addingAsset) {
        if (f.kind !== 'buy') return;
        if (existingAsset && existingAsset.cls !== cls) return;
        assetId = existingAsset?.id ?? name;
        if (!existingAsset) d.assets.push({ id: assetId, name, cls });
      } else {
        const selectedAsset = d.assets.find((asset) => asset.id === g('asset-select').value && asset.cls === cls);
        if (!selectedAsset) return;
        assetId = selectedAsset.id;
      }
    }
    const rec = {
      id: tx?.id ?? store.uid(),
      assetId,
      kind: f.kind,
      amount: parseNum(g('amount').value),
      fees: parseNum(g('fees').value),
      date: g('date').value || isoDay(),
      note: tx?.note || '',
    };
    const otherTransactions = d.txs.filter((transaction) => transaction.id !== rec.id);
    if (!cashLedgerValid(d.cashTxs, [...otherTransactions, rec], rec.date)) {
      const warning = g('cash-ledger-warning');
      warning.hidden = false;
      warning.textContent = f.kind === 'buy'
        ? 'This purchase would make cash negative. Record the cash deposit first, using its original date.'
        : 'This transaction would make cash negative. Check the cash history.';
      return;
    }
    if (tx) d.txs[d.txs.findIndex((t) => t.id === tx.id)] = rec;
    else d.txs.push(rec);
    const savedAsset = d.assets.find((asset) => asset.id === assetId);
    if (savedAsset) savedAsset.isActive = f.kind !== 'sell' || !g('sell-entire').checked;
    store.save();
    close();
    render();
  });

  document.body.classList.add('modal');
  sync();
  if (!tx) g('cls').focus({ preventScroll: true });
}

function openValuationSheet() {
  const data = store.get();
  sheetRoot.innerHTML = `
  <div class="scrim" data-close></div>
  <form class="sheet" id="valuation-form" novalidate role="dialog" aria-modal="true" aria-label="Update Wallet Valuation">
    <div class="sheet-head">
      <b>Update Wallet Valuation</b>
    </div>
    <div class="sheet-body">
      <p class="muted small">Enter the EUR value for each asset type held on the selected date.</p>
      <label class="lbl" for="valuation-date">Date</label>
      <input id="valuation-date" class="field" type="date" max="${isoDay()}" value="${isoDay()}" />
      <div id="valuation-fields"></div>
      <div class="sheet-actions">
        <button type="button" class="btn danger" data-close>Cancel</button>
        <button type="submit" class="btn primary" id="save-valuation" disabled>Save</button>
      </div>
    </div>
  </form>`;

  const form = $('#valuation-form');
  const save = $('#save-valuation');
  const date = $('#valuation-date', form);
  const fieldsRoot = $('#valuation-fields', form);
  const valuesByType = new Map();
  const close = () => {
    sheetRoot.innerHTML = '';
    document.body.classList.remove('modal');
    document.removeEventListener('keydown', onEscape);
  };
  const sync = () => {
    const fields = [...form.querySelectorAll('.valuation-value')];
    save.disabled = !fields.length || !date.value ||
      fields.some((field) => !validNum(field.value));
  };
  const renderFields = () => {
    const heldTypes = new Set(assetTypesHeldAt(data.assets, data.txs, date.value));
    const types = assetTypes(data.assets).filter((type) => heldTypes.has(type));
    fieldsRoot.innerHTML = types.length
      ? types.map((type) => `<label class="lbl">${esc(classInfo(type).title)} Value (€)
        <input class="field valuation-value" data-value-type="${esc(type)}" inputmode="decimal" placeholder="0.00" autocomplete="off" /></label>`).join('')
      : '<p class="muted small" style="margin-top:12px">No assets were held on this date based on transaction history.</p>';
    for (const field of fieldsRoot.querySelectorAll('.valuation-value')) {
      field.value = valuesByType.get(field.dataset.valueType) ?? '';
    }
    sync();
  };
  form.addEventListener('input', (event) => {
    const field = event.target.closest('.valuation-value');
    if (field) valuesByType.set(field.dataset.valueType, field.value);
    sync();
  });
  date.addEventListener('input', renderFields);
  date.addEventListener('change', renderFields);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (save.disabled) return;
    const values = Object.fromEntries([...form.querySelectorAll('.valuation-value')]
      .map((field) => [field.dataset.valueType, parseNum(field.value)]));
    data.valuations.push({
      id: store.uid(),
      date: date.value,
      values,
    });
    store.save();
    close();
    render();
  });
  form.parentElement.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  const onEscape = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onEscape);
  document.body.classList.add('modal');
  renderFields();
}

function openCashSheet(existingTransaction = null) {
  const data = store.get();
  let kind = existingTransaction?.kind ?? 'deposit';
  sheetRoot.innerHTML = `
  <div class="scrim" data-close></div>
  <form class="sheet" id="cash-form" novalidate role="dialog" aria-modal="true" aria-label="Cash">
    <div class="sheet-head">
      <b id="cash-sheet-title">${existingTransaction ? `Edit ${kind === 'deposit' ? 'Deposit' : 'Withdraw'}` : 'Cash'}</b>
    </div>
    <div class="sheet-body">
      <div class="seg" id="cash-kind-seg">
        <button type="button" data-cash-kind="deposit" class="${kind === 'deposit' ? 'on' : ''}">Deposit</button>
        <button type="button" data-cash-kind="withdraw" class="${kind === 'withdraw' ? 'on' : ''}">Withdraw</button>
      </div>
      <label class="lbl" for="cash-amount">Amount (€)</label>
      <input id="cash-amount" class="field" inputmode="decimal" placeholder="0.00" autocomplete="off" value="${existingTransaction?.amount ?? ''}" />
      <label class="lbl" for="cash-date">Date</label>
      <input id="cash-date" class="field" type="date" max="${isoDay()}" value="${existingTransaction?.date ?? isoDay()}" />
      <p class="muted small" id="cash-balance-hint">Current cash balance: ${F.money(new Portfolio(data.assets, data.txs, data.valuations, data.cashTxs).cashBalance())}. Buys reduce cash and sells add net proceeds. If cash is negative, record the missing deposit using its original date.</p>
      ${existingTransaction ? '<button type="button" class="btn danger wide" id="delete-cash">Delete operation</button>' : ''}
      <div class="sheet-actions">
        <button type="button" class="btn danger" data-close>Cancel</button>
        <button type="submit" class="btn primary" id="save-cash" disabled>Save</button>
      </div>
    </div>
  </form>`;

  const form = $('#cash-form');
  const save = $('#save-cash');
  const amount = $('#cash-amount');
  const date = $('#cash-date');
  const close = () => {
    sheetRoot.innerHTML = '';
    document.body.classList.remove('modal');
    document.removeEventListener('keydown', onEscape);
  };
  form.querySelector('#delete-cash')?.addEventListener('click', () => {
    const operation = kind === 'deposit' ? 'deposit' : 'withdrawal';
    if (!confirm(`Delete this cash ${operation}?`)) return;
    const currentData = store.get();
    const index = currentData.cashTxs.findIndex((transaction) => transaction.id === existingTransaction.id);
    if (index < 0) {
      alert('This cash operation is no longer available. Refresh history and try again.');
      return;
    }
    const nextCashTxs = currentData.cashTxs.filter((transaction) => transaction.id !== existingTransaction.id);
    if (!cashLedgerValid(nextCashTxs, currentData.txs)) {
      alert('Deleting this operation would make the cash balance negative. Add or correct a cash deposit first.');
      return;
    }
    currentData.cashTxs = nextCashTxs;
    store.save();
    close();
    render();
  });
  const sync = () => {
    const raw = amount.value.trim();
    const value = parseNum(raw);
    const currentData = store.get();
    const previous = existingTransaction
      ? currentData.cashTxs.find((transaction) => transaction.id === existingTransaction.id)
      : null;
    const record = {
      ...(previous || {}),
      kind,
      amount: value,
      date: date.value,
    };
    const nextCashTxs = existingTransaction
      ? previous && currentData.cashTxs.map((transaction) =>
        transaction.id === existingTransaction.id ? record : transaction)
      : [...currentData.cashTxs, record];
    save.disabled = !raw || value <= 0 || !date.value || !nextCashTxs ||
      !cashLedgerValid(nextCashTxs, currentData.txs, existingTransaction ? undefined : record.date);
  };

  form.querySelector('#cash-kind-seg').addEventListener('click', (event) => {
    const button = event.target.closest('[data-cash-kind]');
    if (!button) return;
    kind = button.dataset.cashKind;
    form.querySelectorAll('[data-cash-kind]').forEach((item) => item.classList.toggle('on', item === button));
    if (existingTransaction) {
      $('#cash-sheet-title', form).textContent = `Edit ${kind === 'deposit' ? 'Deposit' : 'Withdraw'}`;
    }
    sync();
  });
  form.addEventListener('input', sync);
  form.addEventListener('change', sync);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const currentData = store.get();
    const index = existingTransaction
      ? currentData.cashTxs.findIndex((transaction) => transaction.id === existingTransaction.id)
      : -1;
    if (existingTransaction && index < 0) {
      alert('This cash operation is no longer available. Refresh history and try again.');
      return;
    }
    const record = {
      ...(existingTransaction ? currentData.cashTxs[index] : { id: store.uid() }),
      kind,
      amount: parseNum(amount.value),
      date: date.value,
    };
    const nextCashTxs = existingTransaction
      ? currentData.cashTxs.map((transaction, transactionIndex) =>
        transactionIndex === index ? record : transaction)
      : [...currentData.cashTxs, record];
    if (!cashLedgerValid(nextCashTxs, currentData.txs, existingTransaction ? undefined : record.date)) return;
    currentData.cashTxs = nextCashTxs;
    store.save();
    close();
    render();
  });
  form.parentElement.addEventListener('click', (event) => {
    if (event.target.closest('[data-close]')) close();
  });
  const onEscape = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onEscape);
  document.body.classList.add('modal');
  amount.focus({ preventScroll: true });
}

function setActionMenu(open, focusFirst = false) {
  const button = $('#action-menu-toggle');
  const menu = $('#action-menu');
  if (!button || !menu) return;
  menu.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  if (open && focusFirst) menu.querySelector('[role="menuitem"]')?.focus();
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

function exportBackup() {
  const name = `investtrack-backup-${isoDay()}.json`;
  download(name, JSON.stringify(store.snapshot(), null, 2));
  markBackup();
}

function afterSync(result) {
  if (result === 'restored') ui.tab = 'overview';
  render();
}

view.addEventListener('submit', async (event) => {
  if (event.target.id !== 'login-form') return;
  event.preventDefault();
  if (loginInProgress) return;

  const passwordInput = $('#app-password');
  const loginButton = $('#login-form [type="submit"]');
  if (!passwordInput || !loginButton || loginButton.disabled) return;

  loginInProgress = true;
  loginButton.disabled = true;
  try {
    await neon.connect(passwordInput.value);
    if ($('#app-password')) $('#app-password').value = '';
    ui.tab = 'overview';
    render();
  } finally {
    loginInProgress = false;
    const currentButton = $('#login-form [type="submit"]');
    if (currentButton) currentButton.disabled = !neon.state.ready;
  }
});

document.addEventListener('click', async (e) => {
  const t = e.target;
  if (!t.closest('.action-menu')) setActionMenu(false);
  const formulaInfoToggle = t.closest('[data-formula-info-toggle]');
  if (formulaInfoToggle) {
    const wrapper = formulaInfoToggle.closest('.formula-info');
    const shouldOpen = !wrapper.classList.contains('is-open');
    closeFormulaTooltips();
    setFormulaTooltipOpen(wrapper, shouldOpen);
    return;
  }
  if (!t.closest('.formula-info')) closeFormulaTooltips();
  if (t.closest('#action-menu-toggle')) {
    const shouldOpen = $('#action-menu').hidden;
    setActionMenu(shouldOpen, shouldOpen);
    return;
  }
  const menuAction = t.closest('[data-menu-action]')?.dataset.menuAction;
  if (menuAction) {
    setActionMenu(false);
    if (!neon.state.authenticated) return;
    if (menuAction === 'cash') openCashSheet();
    else if (menuAction === 'transaction') openSheet();
    else if (menuAction === 'valuation') openValuationSheet();
    return;
  }
  const tab = t.closest('[data-tab]');
  if (tab) { ui.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); return; }
  if (t.closest('#gear')) { ui.tab = 'settings'; render(); window.scrollTo(0, 0); return; }
  const hr = t.closest('[data-hr]');
  if (hr) { ui.heroRange = hr.dataset.hr; return render(); }
  const clearActivityDates = t.closest('[data-clear-activity-dates]');
  if (clearActivityDates) {
    ui.activityFrom = '';
    ui.activityTo = '';
    $('#activity-from').value = '';
    $('#activity-to').value = '';
    clearActivityDates.disabled = true;
    refreshActivityList();
    return;
  }
  const clearCashFlowDates = t.closest('[data-clear-cash-flow-dates]');
  if (clearCashFlowDates) {
    ui.cashFlowFrom = '';
    ui.cashFlowTo = '';
    $('#cash-flow-from').value = '';
    $('#cash-flow-to').value = '';
    clearCashFlowDates.disabled = true;
    drawCashFlowChart(store.get().cashTxs);
    return;
  }
  const clearMonthlyReturnDates = t.closest('[data-clear-monthly-return-dates]');
  if (clearMonthlyReturnDates) {
    ui.monthlyReturnFrom = '';
    ui.monthlyReturnTo = '';
    $('#monthly-return-from').value = '';
    $('#monthly-return-to').value = '';
    clearMonthlyReturnDates.disabled = true;
    const { assets, txs, valuations, cashTxs } = store.get();
    drawMonthlyReturnChart(new Portfolio(assets, txs, valuations, cashTxs));
    return;
  }
  const clearMonthlyCumulativeGainDates = t.closest('[data-clear-monthly-cumulative-gain-dates]');
  if (clearMonthlyCumulativeGainDates) {
    ui.monthlyCumulativeGainFrom = '';
    ui.monthlyCumulativeGainTo = '';
    $('#monthly-cumulative-gain-from').value = '';
    $('#monthly-cumulative-gain-to').value = '';
    clearMonthlyCumulativeGainDates.disabled = true;
    const { assets, txs, valuations, cashTxs } = store.get();
    drawMonthlyCumulativeGainChart(new Portfolio(assets, txs, valuations, cashTxs));
    return;
  }
  const fl = t.closest('[data-filter]');
  if (fl) { ui.filter = fl.dataset.filter; return render(); }
  const breakdownFilter = t.closest('[data-breakdown-filter]');
  if (breakdownFilter) {
    ui.breakdownFilter = breakdownFilter.dataset.breakdownFilter;
    const { assets, txs, valuations, cashTxs } = store.get();
    const p = new Portfolio(assets, txs, valuations, cashTxs);
    const breakdown = $('#portfolio-breakdown');
    breakdown.innerHTML = renderPortfolioBreakdown(p);
    [...breakdown.querySelectorAll('[data-breakdown-filter]')]
      .find((button) => button.dataset.breakdownFilter === ui.breakdownFilter)
      ?.focus({ preventScroll: true });
    return;
  }
  const cashEdit = t.closest('[data-edit-cash]');
  if (cashEdit) {
    const transaction = store.get().cashTxs.find((item) => item.id === cashEdit.dataset.editCash);
    if (transaction) openCashSheet(transaction);
    return;
  }
  const ed = t.closest('[data-edit]');
  if (ed) {
    const tx = store.get().txs.find((x) => x.id === ed.dataset.edit);
    if (tx) openSheet(tx);
    return;
  }
  const act = t.closest('[data-act]')?.dataset.act;
  if (!act) return;
  if (act === 'toggle-login-password') {
    const passwordInput = $('#app-password');
    if (!passwordInput) return;
    const showPassword = passwordInput.type === 'password';
    passwordInput.type = showPassword ? 'text' : 'password';
    const toggle = t.closest('[data-act="toggle-login-password"]');
    toggle.setAttribute('aria-label', showPassword ? 'Hide password' : 'Show password');
    toggle.setAttribute('aria-pressed', String(showPassword));
    toggle.innerHTML = passwordToggleIcon(showPassword);
    return;
  }
  if (!neon.state.authenticated) return;
  else if (act === 'add') openSheet();
  else if (act === 'goto-settings') { ui.tab = 'settings'; render(); window.scrollTo(0, 0); }
  else if (act === 'export') exportBackup();
  else if (act === 'import') $('#import-file').click();
  else if (act === 'neon-sync') afterSync(await neon.sync());
  else if (act === 'neon-cloud') afterSync(await neon.sync({ force: 'cloud' }));
  else if (act === 'neon-device') {
    if (confirm('Replace the Neon database copy with all data on this device?')) {
      afterSync(await neon.sync({ force: 'device' }));
    }
  } else if (act === 'neon-logout') {
    if (['dirty', 'error', 'conflict'].includes(neon.state.kind) &&
      !confirm('There may be unsynchronized changes. Log out anyway? The local copy will remain on this device.')) return;
    if (await neon.logout()) render();
  } else if (act === 'install' && deferredInstall) {
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    render();
  }
});

document.addEventListener('focusin', (event) => {
  if (!event.target.closest('.formula-info')) closeFormulaTooltips();
});

document.addEventListener('pointerover', (event) => {
  const wrapper = event.target.closest('.formula-info');
  if (wrapper && !wrapper.contains(event.relatedTarget)) positionFormulaTooltip(wrapper);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.querySelector('.formula-info.is-open')) {
    closeFormulaTooltips();
    return;
  }
  const button = $('#action-menu-toggle');
  const menu = $('#action-menu');
  if (event.key === 'Escape' && !menu.hidden) {
    event.preventDefault();
    setActionMenu(false);
    button.focus();
    return;
  }
  if (event.target === button && event.key === 'ArrowDown') {
    event.preventDefault();
    setActionMenu(true, true);
    return;
  }
  if (menu.hidden || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  const current = items.indexOf(document.activeElement);
  const base = current < 0 ? (event.key === 'ArrowUp' ? items.length - 1 : -1) : current;
  const index = event.key === 'Home' ? 0
    : event.key === 'End' ? items.length - 1
      : (base + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  event.preventDefault();
  items[index]?.focus();
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    ui.search = e.target.value;
    refreshActivityList();
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'activity-from' || e.target.id === 'activity-to') {
    updateActivityDateFilter(e.target);
    return;
  }
  if (e.target.id === 'cash-flow-from' || e.target.id === 'cash-flow-to') {
    ui.cashFlowFrom = $('#cash-flow-from').value;
    ui.cashFlowTo = $('#cash-flow-to').value;
    $('[data-clear-cash-flow-dates]').disabled = !ui.cashFlowFrom && !ui.cashFlowTo;
    drawCashFlowChart(store.get().cashTxs);
    return;
  }
  if (e.target.id === 'monthly-return-from' || e.target.id === 'monthly-return-to') {
    ui.monthlyReturnFrom = $('#monthly-return-from').value;
    ui.monthlyReturnTo = $('#monthly-return-to').value;
    $('[data-clear-monthly-return-dates]').disabled = !ui.monthlyReturnFrom && !ui.monthlyReturnTo;
    const { assets, txs, valuations, cashTxs } = store.get();
    drawMonthlyReturnChart(new Portfolio(assets, txs, valuations, cashTxs));
    return;
  }
  if (e.target.id === 'monthly-cumulative-gain-from' || e.target.id === 'monthly-cumulative-gain-to') {
    ui.monthlyCumulativeGainFrom = $('#monthly-cumulative-gain-from').value;
    ui.monthlyCumulativeGainTo = $('#monthly-cumulative-gain-to').value;
    $('[data-clear-monthly-cumulative-gain-dates]').disabled =
      !ui.monthlyCumulativeGainFrom && !ui.monthlyCumulativeGainTo;
    const { assets, txs, valuations, cashTxs } = store.get();
    drawMonthlyCumulativeGainChart(new Portfolio(assets, txs, valuations, cashTxs));
    return;
  }
  if (e.target.id === 'import-file') {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const parsed = store.parseBackup(await file.text());
      if (!confirm(`Import ${parsed.txs.length} transactions? This replaces your current data and will sync it to Neon.`)) return;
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
  resizeTimer = setTimeout(() => {
    if (sheetRoot.firstChild || chartWidthSignature === getChartWidthSignature()) return;
    const { assets, txs, valuations, cashTxs } = store.get();
    drawCharts(new Portfolio(assets, txs, valuations, cashTxs));
  }, 150);
});

// Day change / returning to the app: refresh "today" based values.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !sheetRoot.firstChild) render();
});

// Ask the browser not to evict our data, and keep the sync status line live.
navigator.storage?.persist?.().then((ok) => { persisted = ok; if (ui.tab === 'settings') render(); }).catch(() => {});
neon.onStatus(() => {
  const el = document.activeElement;
  const typing = el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && view.contains(el);
  if (sheetRoot.firstChild || typing) return;
  render();
});

render();
neon.init().then(render);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
  });
}
