// Portfolio maths: average-cost positions, value series, allocation, flows.

export const CLASSES = {
  stocks:  { title: 'Stocks & ETFs',  color: '#8B7CFF', glyph: '↗', qty: 'Shares' },
  crypto:  { title: 'Crypto',         color: '#FBBF24', glyph: '₿', qty: 'Units' },
  savings: { title: 'Savings & PEA',  color: '#5EEAD4', glyph: '▣', qty: 'Units' },
  private: { title: 'Private Market', color: '#38BDF8', glyph: '◆', qty: 'Units / parts' },
};

export const KINDS = {
  buy:       { title: 'Buy',       color: '#8B7CFF', glyph: '↓' },
  sell:      { title: 'Sell',      color: '#FBBF24', glyph: '↑' },
  income:    { title: 'Income',    color: '#34D399', glyph: '✦' },
  valuation: { title: 'Valuation', color: '#38BDF8', glyph: '◇' },
};

export const RANGES = ['1M', '3M', '6M', '1Y', 'All'];

export const tsOf = (d) => new Date(d + 'T12:00:00').getTime();

export function isoDay(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function emptyState() {
  return { qty: 0, cost: 0, price: 0, income: 0, realized: 0 };
}

export function finishState(s) {
  const value = s.qty * s.price;
  const unrealized = value - s.cost;
  return {
    ...s,
    value,
    unrealized,
    ret: s.cost > 0 ? unrealized / s.cost : 0,
    totalGain: unrealized + s.realized + s.income,
  };
}

/** `txs` must be sorted ascending by date. */
export function assetState(txs, at = Date.now()) {
  const s = emptyState();
  for (const t of txs) {
    if (tsOf(t.date) > at) break;
    const fees = t.fees || 0;
    switch (t.kind) {
      case 'buy':
        s.qty += t.qty;
        s.cost += t.qty * t.price + fees;
        s.price = t.price;
        break;
      case 'sell': {
        const sold = Math.min(t.qty, s.qty);
        const avg = s.qty > 0 ? s.cost / s.qty : 0;
        s.realized += sold * (t.price - avg) - fees;
        s.cost -= avg * sold;
        s.qty -= sold;
        if (s.qty < 1e-9) { s.qty = 0; s.cost = 0; }
        s.price = t.price;
        break;
      }
      case 'income':
        s.income += t.qty * t.price - fees;
        break;
      case 'valuation':
        s.price = t.price;
        break;
    }
  }
  return finishState(s);
}

export function cashFlow(t) {
  const gross = t.qty * t.price;
  const fees = t.fees || 0;
  if (t.kind === 'buy') return -(gross + fees);
  if (t.kind === 'sell' || t.kind === 'income') return gross - fees;
  return 0;
}

export class Portfolio {
  constructor(assets, txs) {
    this.assets = assets;
    this.txs = [...txs].sort((a, b) => a.date.localeCompare(b.date));
    this.byAsset = new Map(assets.map((a) => [a.id, []]));
    for (const t of this.txs) this.byAsset.get(t.assetId)?.push(t);
  }

  get earliest() {
    return this.txs.length ? tsOf(this.txs[0].date) : null;
  }

  stateOf(asset, at = Date.now()) {
    return assetState(this.byAsset.get(asset.id) || [], at);
  }

  summary(at = Date.now()) {
    const out = { value: 0, invested: 0, unrealized: 0, realized: 0, income: 0 };
    for (const a of this.assets) {
      const s = this.stateOf(a, at);
      out.value += s.value;
      out.invested += s.cost;
      out.unrealized += s.unrealized;
      out.realized += s.realized;
      out.income += s.income;
    }
    out.totalGain = out.unrealized + out.realized + out.income;
    out.ret = out.invested > 0 ? out.totalGain / out.invested : 0;
    return out;
  }

  rangeStart(range) {
    const d = new Date();
    switch (range) {
      case '1M': d.setMonth(d.getMonth() - 1); break;
      case '3M': d.setMonth(d.getMonth() - 3); break;
      case '6M': d.setMonth(d.getMonth() - 6); break;
      case '1Y': d.setFullYear(d.getFullYear() - 1); break;
      default: return this.earliest ?? new Date().setMonth(d.getMonth() - 1);
    }
    return d.getTime();
  }

  series(range, n = 40) {
    const start = this.rangeStart(range);
    const end = Date.now();
    if (!(start < end)) return [];
    const step = (end - start) / (n - 1);
    return Array.from({ length: n }, (_, i) => {
      const t = i === n - 1 ? end : start + step * i;
      const s = this.summary(t);
      return { t, v: s.value, i: s.invested };
    });
  }

  allocation() {
    const total = this.summary().value;
    if (total <= 0) return [];
    return Object.keys(CLASSES)
      .map((cls) => {
        const value = this.assets
          .filter((a) => a.cls === cls)
          .reduce((sum, a) => sum + this.stateOf(a).value, 0);
        return { cls, value, share: value / total };
      })
      .filter((s) => s.value > 0);
  }

  holdings() {
    return this.assets
      .map((asset) => ({ asset, s: this.stateOf(asset) }))
      .filter((h) => h.s.qty > 0 || h.s.realized !== 0)
      .sort((a, b) => b.s.value - a.s.value);
  }

  byClass() {
    return Object.keys(CLASSES)
      .map((cls) => {
        const states = this.assets.filter((a) => a.cls === cls).map((a) => this.stateOf(a));
        if (!states.length) return null;
        const value = states.reduce((s, x) => s + x.value, 0);
        const cost = states.reduce((s, x) => s + x.cost, 0);
        return { cls, value, ret: cost > 0 ? (value - cost) / cost : 0 };
      })
      .filter(Boolean);
  }

  /** Net money moved into the portfolio per month (buys +, sells −). */
  monthlyFlows(months = 12) {
    const now = new Date();
    const buckets = new Map();
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      buckets.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, { month: d, net: 0 });
    }
    for (const t of this.txs) {
      const b = buckets.get(t.date.slice(0, 7));
      if (!b) continue;
      const fees = t.fees || 0;
      if (t.kind === 'buy') b.net += t.qty * t.price + fees;
      else if (t.kind === 'sell') b.net -= t.qty * t.price - fees;
    }
    return [...buckets.values()];
  }
}

// ---- Demo data -------------------------------------------------------------

export function demoData() {
  const now = new Date();
  const ago = (m, day = 5) => {
    const d = new Date(now.getFullYear(), now.getMonth() - m, day);
    return isoDay(d > now ? now : d);
  };
  let n = 0;
  const id = () => `demo${++n}`;
  const mk = (name, symbol, cls) => ({ id: id(), name, symbol, cls });
  const world = mk('MSCI World ETF', 'CW8', 'stocks');
  const apple = mk('Apple', 'AAPL', 'stocks');
  const btc = mk('Bitcoin', 'BTC', 'crypto');
  const pea = mk('PEA', '', 'savings');
  const life = mk('Life insurance', '', 'savings');
  const fund = mk('Private equity fund', '', 'private');
  const txs = [];
  const add = (a, kind, qty, price, date, fees = 0) =>
    txs.push({ id: id(), assetId: a.id, kind, qty, price, fees, date, note: '' });

  [470, 478, 474, 486, 492, 489, 501, 508, 512, 519].forEach((p, i) => add(world, 'buy', 2, p, ago(9 - i), 1));
  add(world, 'valuation', 1, 531, ago(0, 1));
  add(apple, 'buy', 10, 172, ago(8), 2);
  add(apple, 'buy', 5, 185, ago(5), 2);
  add(apple, 'sell', 4, 214, ago(2), 2);
  add(apple, 'income', 1, 3.4, ago(1));
  add(apple, 'valuation', 1, 228, ago(0, 1));
  add(btc, 'buy', 0.15, 52000, ago(7), 8);
  add(btc, 'buy', 0.10, 61000, ago(4), 6);
  add(btc, 'valuation', 1, 88000, ago(0, 1));
  add(pea, 'buy', 1, 6000, ago(9));
  add(pea, 'buy', 1, 500, ago(5));
  add(pea, 'valuation', 1, 7020, ago(0, 1));
  add(life, 'buy', 1, 8000, ago(9));
  add(life, 'valuation', 1, 8195, ago(3));
  add(life, 'valuation', 1, 8310, ago(0, 1));
  add(fund, 'buy', 5, 1000, ago(8), 25);
  add(fund, 'valuation', 1, 1075, ago(4));
  add(fund, 'valuation', 1, 1130, ago(0, 1));
  return { assets: [world, apple, btc, pea, life, fund], txs };
}
