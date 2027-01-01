// Portfolio calculations for EUR transactions and wallet valuation snapshots.

export const CLASSES = {
  private: { title: 'Private Market', color: '#16834A', glyph: '◆' },
  etf:     { title: 'ETF',            color: '#2E9C5D', glyph: '▦' },
  stocks:  { title: 'Stocks',         color: '#57B875', glyph: '↗' },
  crypto:  { title: 'Crypto',         color: '#E5AE24', glyph: '₿' },
};

export const KINDS = {
  buy:  { title: 'Buy',  color: '#16834A', glyph: '↓' },
  sell: { title: 'Sell', color: '#E5AE24', glyph: '↑' },
};

export const RANGES = ['1M', '3M', '6M', '1Y', 'All'];

export const tsOf = (d) => new Date(d + 'T12:00:00').getTime();

export function isoDay(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function weightedFlows(flows, at) {
  const endDate = isoDay(new Date(at));
  const relevant = flows.filter((flow) => flow.date <= endDate);
  if (!relevant.length) return 0;

  const end = tsOf(endDate);
  const start = Math.min(...relevant.map((flow) => tsOf(flow.date)));
  const span = end - start;
  if (span <= 0) return relevant.reduce((sum, flow) => sum + flow.amount, 0);

  return relevant.reduce((sum, flow) => {
    const weight = Math.max(0, Math.min(1, (end - tsOf(flow.date)) / span));
    return sum + flow.amount * weight;
  }, 0);
}

export function cashFlow(t) {
  const amount = t.amount || 0;
  const fees = t.fees || 0;
  if (t.kind === 'buy') return -(amount + fees);
  if (t.kind === 'sell') return amount - fees;
  return 0;
}

export function monthlyCashFlow(cashTxs, { from = '', to = '', now = new Date() } = {}) {
  const today = isoDay(now);
  const startFilter = from || to;
  const endDate = to || from || today;
  const endMonthIndex = monthIndex(endDate);
  const startMonthIndex = startFilter ? monthIndex(startFilter) : endMonthIndex - 11;
  const startDate = startFilter || isoDay(monthStart(startMonthIndex));
  if (startDate > endDate) return [];

  const buckets = new Map();
  for (let index = startMonthIndex; index <= endMonthIndex; index += 1) {
    const month = monthStart(index);
    const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
    buckets.set(key, { month, deposits: 0, withdrawals: null, hasActivity: false });
  }

  for (const transaction of cashTxs) {
    if (transaction.date < startDate || transaction.date > endDate ||
      !Number.isFinite(transaction.amount)) continue;
    const bucket = buckets.get(transaction.date.slice(0, 7));
    if (!bucket) continue;
    if (transaction.kind === 'deposit') {
      bucket.deposits += transaction.amount;
      bucket.hasActivity = true;
    } else if (transaction.kind === 'withdraw') {
      bucket.withdrawals = (bucket.withdrawals ?? 0) + transaction.amount;
      bucket.hasActivity = true;
    }
  }
  return [...buckets.values()];
}

function monthIndex(date) {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  return year * 12 + month - 1;
}

function monthStart(index) {
  return new Date(Math.floor(index / 12), index % 12, 1);
}

export function cashLedgerValid(cashTxs, txs, throughDate) {
  const changes = new Map();
  const addChange = (date, amount) => {
    const day = date instanceof Date ? isoDay(date) : String(date).slice(0, 10);
    if (throughDate && day > throughDate) return;
    changes.set(day, (changes.get(day) || 0) + amount);
  };
  for (const transaction of cashTxs) {
    addChange(transaction.date, transaction.kind === 'deposit' ? transaction.amount : -transaction.amount);
  }
  for (const transaction of txs) {
    addChange(transaction.date, cashFlow(transaction));
  }

  let balance = 0;
  for (const [, dailyChange] of [...changes].sort(([left], [right]) => left.localeCompare(right))) {
    balance += dailyChange;
    if (balance < -0.005) return false;
  }
  return true;
}

export function assetTypesHeldAt(assets, txs, date) {
  if (!date) return [];
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const positions = new Map();
  for (const transaction of txs) {
    if (transaction.date > date || !assetById.has(transaction.assetId)) continue;
    const change = transaction.kind === 'buy' ? transaction.amount : -transaction.amount;
    positions.set(transaction.assetId, (positions.get(transaction.assetId) || 0) + change);
  }
  return [...new Set(assets
    .filter((asset) => asset.cls && positions.get(asset.id) > 0)
    .map((asset) => asset.cls))];
}

export function xirr(cashFlows) {
  const flows = cashFlows
    .filter((flow) => Number.isFinite(flow.amount) && flow.amount !== 0 && typeof flow.date === 'string')
    .map((flow) => ({ amount: flow.amount, time: tsOf(flow.date) }))
    .filter((flow) => Number.isFinite(flow.time));
  if (!flows.some((flow) => flow.amount < 0) || !flows.some((flow) => flow.amount > 0)) return null;

  const start = Math.min(...flows.map((flow) => flow.time));
  const end = Math.max(...flows.map((flow) => flow.time));
  if (end <= start) return null;
  const terms = flows.map((flow) => ({
    amount: flow.amount,
    years: (flow.time - start) / (365 * 864e5),
  }));
  const npvSign = (logRate) => {
    const logs = terms.map((flow) => Math.log(Math.abs(flow.amount)) - logRate * flow.years);
    const maxLog = Math.max(...logs);
    return terms.reduce((sum, flow, index) =>
      sum + Math.sign(flow.amount) * Math.exp(logs[index] - maxLog), 0);
  };

  const roots = [];
  const addRoot = (logRate) => {
    if (!roots.some((root) => Math.abs(root - logRate) < 1e-7)) roots.push(logRate);
  };
  const minLogRate = -20;
  const maxLogRate = 20;
  const intervals = 800;
  let left = minLogRate;
  let leftValue = npvSign(left);

  for (let index = 1; index <= intervals; index += 1) {
    const right = minLogRate + ((maxLogRate - minLogRate) * index) / intervals;
    const rightValue = npvSign(right);
    if (leftValue === 0) addRoot(left);
    if (rightValue === 0) addRoot(right);
    if ((leftValue < 0 && rightValue > 0) || (leftValue > 0 && rightValue < 0)) {
      let low = left;
      let high = right;
      let lowValue = leftValue;
      for (let iteration = 0; iteration < 100; iteration += 1) {
        const middle = (low + high) / 2;
        const middleValue = npvSign(middle);
        if (Math.abs(middleValue) < 1e-13 || high - low < 1e-12) {
          low = middle;
          high = middle;
          break;
        }
        if ((lowValue < 0 && middleValue > 0) || (lowValue > 0 && middleValue < 0)) {
          high = middle;
        } else {
          low = middle;
          lowValue = middleValue;
        }
      }
      addRoot((low + high) / 2);
    }
    left = right;
    leftValue = rightValue;
  }

  if (roots.length !== 1) return null;
  const rate = Math.expm1(roots[0]);
  return Number.isFinite(rate) ? rate : null;
}

export function assetTypePerformance(assets, txs, values, at = new Date()) {
  const throughDate = isoDay(at);
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const byType = new Map();
  for (const tx of txs) {
    const asset = assetById.get(tx.assetId);
    if (!asset?.cls || tx.date > throughDate) continue;
    if (!byType.has(asset.cls)) byType.set(asset.cls, []);
    byType.get(asset.cls).push(tx);
  }

  return [...byType].map(([type, transactions]) => {
    const invested = transactions.reduce((sum, tx) =>
      sum + (tx.kind === 'buy' ? tx.amount + tx.fees : 0), 0);
    const sold = transactions.reduce((sum, tx) =>
      sum + (tx.kind === 'sell' ? tx.amount - tx.fees : 0), 0);
    const hasActiveAssets = assets.some((asset) => asset.cls === type && asset.isActive !== false);
    const hasCurrentValue = !hasActiveAssets ||
      (Object.prototype.hasOwnProperty.call(values, type) && Number.isFinite(Number(values[type])));
    const currentValue = hasActiveAssets
      ? (hasCurrentValue ? Number(values[type]) : null)
      : 0;
    const profit = currentValue === null ? null : currentValue + sold - invested;
    const totalReturn = profit !== null && invested > 0 ? profit / invested : null;
    const flows = transactions.map((tx) => ({
      date: tx.date,
      amount: tx.kind === 'buy' ? -(tx.amount + tx.fees) : tx.amount - tx.fees,
    }));
    if (currentValue === null) {
      return { type, invested, sold, currentValue, profit, totalReturn, annualizedReturn: null };
    }
    if (currentValue > 0) flows.push({ date: throughDate, amount: currentValue });
    return {
      type,
      invested,
      sold,
      currentValue,
      profit,
      totalReturn,
      annualizedReturn: xirr(flows),
    };
  });
}

export function assetTypeBreakdown(assets, txs, values, at = new Date()) {
  const throughDate = isoDay(at);
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const byType = new Map();
  for (const tx of txs) {
    const asset = assetById.get(tx.assetId);
    if (!asset?.cls || tx.date > throughDate) continue;
    if (!byType.has(asset.cls)) {
      byType.set(asset.cls, { type: asset.cls, bought: 0, buyFees: 0, sold: 0, sellFees: 0 });
    }
    const totals = byType.get(asset.cls);
    if (tx.kind === 'buy') {
      totals.bought += tx.amount;
      totals.buyFees += tx.fees || 0;
    } else if (tx.kind === 'sell') {
      totals.sold += tx.amount;
      totals.sellFees += tx.fees || 0;
    }
  }

  let totalInvestedForRoi = 0;
  let totalProfitForRoi = 0;
  let totalRoiKnown = true;
  const rows = [...byType.values()].map((row) => {
    const hasActiveAssets = assets.some((asset) => asset.cls === row.type && asset.isActive !== false);
    const hasCurrentValue = !hasActiveAssets ||
      (Object.prototype.hasOwnProperty.call(values, row.type) && Number.isFinite(Number(values[row.type])));
    const currentValue = hasActiveAssets ? Number(values[row.type]) || 0 : 0;
    const invested = row.bought + row.buyFees;
    const profit = !hasCurrentValue
      ? null
      : currentValue + row.sold - row.sellFees - invested;
    const roi = profit !== null && invested > 0 ? profit / invested : null;
    totalInvestedForRoi += invested;
    if (profit === null) totalRoiKnown = false;
    else totalProfitForRoi += profit;
    const { buyFees, ...displayRow } = row;
    return { ...displayRow, currentValue, roiEur: profit, roi };
  });
  const total = rows.reduce((sum, row) => ({
    bought: sum.bought + row.bought,
    sold: sum.sold + row.sold,
    sellFees: sum.sellFees + row.sellFees,
    currentValue: sum.currentValue + row.currentValue,
  }), { bought: 0, sold: 0, sellFees: 0, currentValue: 0 });
  total.roiEur = totalRoiKnown ? totalProfitForRoi : null;
  total.roi = totalRoiKnown && totalInvestedForRoi > 0
    ? totalProfitForRoi / totalInvestedForRoi
    : null;
  return { rows, total };
}

export class Portfolio {
  constructor(assets, txs, valuations = [], cashTxs = []) {
    this.assets = assets;
    this.assetById = new Map(assets.map((asset) => [asset.id, asset]));
    this.txs = [...txs].sort((a, b) => a.date.localeCompare(b.date));
    this.cashTxs = [...cashTxs].sort((a, b) => a.date.localeCompare(b.date));
    this.valuations = [...valuations].sort((a, b) => a.date.localeCompare(b.date));
    this.types = [...new Set(assets.map((a) => a.cls).filter(Boolean))];
  }

  get earliest() {
    const dates = [...this.txs, ...this.cashTxs, ...this.valuations].map((x) => tsOf(x.date));
    return dates.length ? Math.min(...dates) : null;
  }

  cashBalance(at = Date.now()) {
    const throughDate = isoDay(new Date(at));
    const externalFlows = this.cashTxs.reduce((balance, transaction) => {
      if (transaction.date > throughDate) return balance;
      return balance + (transaction.kind === 'deposit' ? transaction.amount : -transaction.amount);
    }, 0);
    const investmentFlows = this.txs.reduce((balance, transaction) => {
      if (transaction.date > throughDate) return balance;
      return balance + cashFlow(transaction);
    }, 0);
    return externalFlows + investmentFlows;
  }

  totalInvestedAt(at = Date.now()) {
    const throughDate = isoDay(new Date(at));
    return this.cashTxs.reduce((total, transaction) => {
      if (transaction.date > throughDate) return total;
      return total + (transaction.kind === 'deposit' ? transaction.amount : -transaction.amount);
    }, 0);
  }

  valuationAt(at = Date.now()) {
    let latest = null;
    for (const valuation of this.valuations) {
      if (tsOf(valuation.date) > at) break;
      latest = valuation;
    }
    return latest;
  }

  valuesAt(at = Date.now()) {
    return this.valuationAt(at)?.values || {};
  }

  hasTypeValuation(type, at = Date.now()) {
    const values = this.valuationAt(at)?.values;
    return !!values && Object.prototype.hasOwnProperty.call(values, type) && Number.isFinite(values[type]);
  }

  hasCompleteValuation(at = Date.now()) {
    const valuation = this.valuationAt(at);
    return !!valuation && this.types.every((type) =>
      Object.prototype.hasOwnProperty.call(valuation.values, type) && Number.isFinite(valuation.values[type]));
  }

  flowsByType(at = Date.now()) {
    const flows = Object.fromEntries(this.types.map((type) => [type, 0]));
    const throughDate = isoDay(new Date(at));
    for (const tx of this.txs) {
      if (tx.date > throughDate) break;
      const asset = this.assetById.get(tx.assetId);
      if (asset) flows[asset.cls] = (flows[asset.cls] || 0) + cashFlow(tx);
    }
    return flows;
  }

  summary(at = Date.now()) {
    const hasValuation = this.types.length
      ? this.hasCompleteValuation(at)
      : this.cashTxs.some((transaction) => transaction.date <= isoDay(new Date(at)));
    const values = this.valuesAt(at);
    const investmentValue = this.types.reduce((sum, type) => sum + (Number(values[type]) || 0), 0);
    const cashBalance = this.cashBalance(at);
    const value = investmentValue + cashBalance;
    const invested = this.totalInvestedAt(at);
    const totalGain = hasValuation ? value - invested : 0;
    return {
      value,
      invested,
      totalGain,
      ret: hasValuation && invested > 0 ? totalGain / invested : 0,
      hasValuation,
    };
  }

  monthlyReturns() {
    const byMonth = new Map();
    const today = isoDay();
    const valuations = [...this.valuations].sort((a, b) => a.date.localeCompare(b.date));

    for (const valuation of valuations) {
      if (valuation.date > today) continue;
      const monthKey = valuation.date.slice(0, 7);
      const values = valuation.values;
      const entries = values && typeof values === 'object' && !Array.isArray(values)
        ? Object.entries(values)
        : [];
      const heldTypes = assetTypesHeldAt(this.assets, this.txs, valuation.date);
      const valid = entries.length > 0 &&
        entries.every(([, value]) => Number.isFinite(value) && value >= 0) &&
        heldTypes.length > 0 &&
        heldTypes.every((type) =>
          Object.prototype.hasOwnProperty.call(values, type) &&
          Number.isFinite(values[type]) && values[type] >= 0);
      if (!valid) {
        byMonth.set(monthKey, null);
        continue;
      }

      const walletValuation = entries.reduce((sum, [, value]) => sum + value, 0);
      const at = tsOf(valuation.date);
      const cashBalance = this.cashBalance(at);
      const totalInvested = this.totalInvestedAt(at);
      if (!Number.isFinite(walletValuation) || !Number.isFinite(cashBalance) ||
        !Number.isFinite(totalInvested)) {
        byMonth.set(monthKey, null);
        continue;
      }
      byMonth.set(monthKey, {
        monthKey,
        month: new Date(`${monthKey}-01T12:00:00`),
        walletValuation,
        cashBalance,
        totalInvested,
        cumulativeGain: walletValuation + cashBalance - totalInvested,
      });
    }

    const monthlyRecords = [...byMonth.entries()].sort(([left], [right]) => left.localeCompare(right));
    const results = [];
    let firstAvailable = true;
    let previous = null;
    for (const [monthKey, record] of monthlyRecords) {
      if (!record) {
        previous = null;
        continue;
      }
      const monthlyReturn = firstAvailable
        ? record.cumulativeGain
        : previous && monthIndex(monthKey) === monthIndex(previous.monthKey) + 1
          ? record.cumulativeGain - previous.cumulativeGain
          : null;
      results.push({ ...record, monthlyReturn });
      firstAvailable = false;
      previous = record;
    }
    return results;
  }

  rangeStart(range) {
    const d = new Date();
    switch (range) {
      case '1M': d.setMonth(d.getMonth() - 1); break;
      case '3M': d.setMonth(d.getMonth() - 3); break;
      case '6M': d.setMonth(d.getMonth() - 6); break;
      case '1Y': d.setFullYear(d.getFullYear() - 1); break;
      case 'YTD': return new Date(d.getFullYear(), 0, 1).getTime();
      default: return this.earliest ?? new Date().setMonth(d.getMonth() - 1);
    }
    return d.getTime();
  }

  series(range) {
    const start = isoDay(new Date(this.rangeStart(range)));
    const end = isoDay();
    return this.valuations
      .filter((valuation) => valuation.date >= start && valuation.date <= end)
      .map((valuation) => {
        const t = tsOf(valuation.date);
        const hasValues = valuation.values && typeof valuation.values === 'object' &&
          !Array.isArray(valuation.values);
        const values = hasValues ? valuation.values : {};
        const investmentValue = this.types.reduce(
          (sum, type) => sum + (Number(values[type]) || 0),
          0,
        );
        const cash = this.cashBalance(t);
        const invested = this.totalInvestedAt(t);
        const v = investmentValue + cash;
        const heldTypes = assetTypesHeldAt(this.assets, this.txs, valuation.date);
        const hasHistoricalValuation = hasValues &&
          Object.values(values).every((value) => Number.isFinite(value) && value >= 0) &&
          heldTypes.every((type) =>
            Object.prototype.hasOwnProperty.call(values, type) &&
            Number.isFinite(values[type]) && values[type] >= 0);
        const gain = hasHistoricalValuation ? v - invested : null;
        const ret = gain === null ? null : invested > 0 ? gain / invested : 0;
        return { t, v, i: invested, gain, ret, cash };
      });
  }

  allocation() {
    if (!this.hasCompleteValuation()) return [];
    const values = this.valuesAt();
    const total = this.types.reduce((sum, type) => sum + (Number(values[type]) || 0), 0);
    if (total <= 0) return [];
    return this.types
      .map((cls) => ({ cls, value: Number(values[cls]) || 0, share: (Number(values[cls]) || 0) / total }))
      .filter((s) => s.value > 0);
  }

  holdings() {
    const values = this.valuesAt();
    const flows = this.flowsByType();
    return this.types.map((cls) => {
      const transactions = this.txs.filter((tx) => this.assetById.get(tx.assetId)?.cls === cls);
      const value = Number(values[cls]) || 0;
      const totalGain = value + (flows[cls] || 0);
      const hasValuation = this.hasTypeValuation(cls);
      const weightedInvested = weightedFlows(transactions.map((tx) => ({
        date: tx.date,
        amount: -cashFlow(tx),
      })), Date.now());
      return {
        asset: { name: CLASSES[cls]?.title || cls, cls },
        s: {
          value,
          gain: totalGain,
          ret: hasValuation && weightedInvested > 0 ? totalGain / weightedInvested : 0,
          hasValuation,
        },
      };
    }).sort((a, b) => b.s.value - a.s.value);
  }

  byClass() {
    return this.holdings().map(({ asset, s }) => ({
      cls: asset.cls, value: s.value, ret: s.ret, hasValuation: s.hasValuation,
    }));
  }
}
