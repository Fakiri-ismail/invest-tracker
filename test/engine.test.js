import test from 'node:test';
import assert from 'node:assert/strict';
import { Portfolio, assetTypeBreakdown, assetTypePerformance, assetTypesHeldAt, cashLedgerValid, isoDay, monthlyCashFlow, tsOf, xirr } from '../js/engine.js';

test('monthly cash flow filters dates, excludes null withdrawals, and preserves explicit zero', () => {
  const transactions = [
    { kind: 'deposit', amount: 50, date: '2025-06-14' },
    { kind: 'deposit', amount: 100, date: '2025-06-15' },
    { kind: 'withdraw', amount: null, date: '2025-06-20' },
    { kind: 'withdraw', amount: 0, date: '2025-06-21' },
    { kind: 'withdraw', amount: 40, date: '2025-07-10' },
    { kind: 'deposit', amount: 75, date: '2025-07-11' },
  ];
  const months = monthlyCashFlow(transactions, {
    from: '2025-06-15',
    to: '2025-07-10',
    now: new Date('2025-07-15T12:00:00'),
  });

  assert.deepEqual(months.map(({ month, deposits, withdrawals, hasActivity }) => ({
    month: `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`,
    deposits,
    withdrawals,
    hasActivity,
  })), [
    { month: '2025-06', deposits: 100, withdrawals: 0, hasActivity: true },
    { month: '2025-07', deposits: 0, withdrawals: 40, hasActivity: true },
  ]);
});

test('monthly cash flow defaults to 12 months and treats equal filter dates as a single day', () => {
  const transactions = [
    { kind: 'withdraw', amount: null, date: '2026-01-10' },
    { kind: 'withdraw', amount: 25, date: '2026-12-25' },
  ];
  const now = new Date('2026-12-25T12:00:00');
  const defaultRange = monthlyCashFlow(transactions, { now });
  const singleFrom = monthlyCashFlow(transactions, { from: '2026-12-25', now });
  const singleTo = monthlyCashFlow(transactions, { to: '2026-12-25', now });
  const nullOnly = monthlyCashFlow(transactions.slice(0, 1), {
    from: '2026-01-10',
    to: '2026-01-10',
    now,
  });
  const zeroOnly = monthlyCashFlow([
    { kind: 'withdraw', amount: 0, date: '2026-01-10' },
  ], {
    from: '2026-01-10',
    to: '2026-01-10',
    now,
  });

  assert.equal(defaultRange.length, 12);
  assert.equal(defaultRange[0].month.getMonth(), 0);
  assert.equal(singleFrom.length, 1);
  assert.equal(singleTo.length, 1);
  assert.equal(singleFrom[0].withdrawals, 25);
  assert.equal(singleTo[0].withdrawals, 25);
  assert.equal(nullOnly[0].withdrawals, null);
  assert.equal(nullOnly[0].hasActivity, false);
  assert.equal(zeroOnly[0].withdrawals, 0);
  assert.equal(zeroOnly[0].hasActivity, true);
  assert.deepEqual(monthlyCashFlow(transactions, { from: '2026-12-26', to: '2026-12-25', now }), []);
});

test('overview asset breakdown separates buy amounts, sale amounts, sell fees, and sold-out value', () => {
  const assets = [
    { id: 'stock', name: 'Stock', cls: 'stocks', isActive: true },
    { id: 'sold-etf', name: 'Sold ETF', cls: 'etf', isActive: false },
  ];
  const txs = [
    { id: 'stock-buy', assetId: 'stock', kind: 'buy', amount: 100, fees: 5, date: '2025-01-01' },
    { id: 'stock-sell', assetId: 'stock', kind: 'sell', amount: 40, fees: 2, date: '2025-03-01' },
    { id: 'etf-buy', assetId: 'sold-etf', kind: 'buy', amount: 50, fees: 3, date: '2025-01-01' },
    { id: 'etf-sell', assetId: 'sold-etf', kind: 'sell', amount: 60, fees: 4, date: '2025-04-01' },
    { id: 'future-buy', assetId: 'stock', kind: 'buy', amount: 500, fees: 1, date: '2027-01-01' },
  ];
  const result = assetTypeBreakdown(
    assets,
    txs,
    { stocks: 75, etf: 900 },
    new Date('2026-01-01T12:00:00'),
  );

  assert.deepEqual(result.rows, [
    { type: 'stocks', bought: 100, sold: 40, sellFees: 2, currentValue: 75, roiEur: 8, roi: 8 / 105 },
    { type: 'etf', bought: 50, sold: 60, sellFees: 4, currentValue: 0, roiEur: 3, roi: 3 / 53 },
  ]);
  assert.deepEqual(result.total, {
    bought: 150,
    sold: 100,
    sellFees: 6,
    currentValue: 75,
    roiEur: 11,
    roi: 11 / 158,
  });
});

test('asset type performance includes net fees, sales, and current remaining value', () => {
  const assets = [
    { id: 'stock', name: 'Stock', cls: 'stocks', isActive: true },
    { id: 'sold', name: 'Sold asset', cls: 'etf', isActive: false },
  ];
  const txs = [
    { id: 'stock-buy', assetId: 'stock', kind: 'buy', amount: 100, fees: 2, date: '2025-01-01' },
    { id: 'stock-sell', assetId: 'stock', kind: 'sell', amount: 30, fees: 1, date: '2025-06-01' },
    { id: 'etf-buy', assetId: 'sold', kind: 'buy', amount: 50, fees: 2, date: '2025-01-01' },
    { id: 'etf-sell', assetId: 'sold', kind: 'sell', amount: 65, fees: 1, date: '2025-12-01' },
  ];
  const performance = assetTypePerformance(
    assets,
    txs,
    { stocks: 90, ETF: 500 },
    new Date('2026-01-01T12:00:00'),
  );
  const stocks = performance.find((item) => item.type === 'stocks');
  const etf = performance.find((item) => item.type === 'etf');

  assert.deepEqual(
    { invested: stocks.invested, sold: stocks.sold, currentValue: stocks.currentValue, profit: stocks.profit },
    { invested: 102, sold: 29, currentValue: 90, profit: 17 },
  );
  assert.equal(stocks.totalReturn, 17 / 102);
  assert.equal(etf.invested, 52);
  assert.equal(etf.sold, 64);
  assert.equal(etf.currentValue, 0);
  assert.equal(etf.profit, 12);
  assert.equal(etf.totalReturn, 12 / 52);
  assert.ok(Number.isFinite(etf.annualizedReturn));
});

test('XIRR computes dated annualized returns and reports unsolvable flows as unavailable', () => {
  assert.ok(Math.abs(xirr([
    { date: '2025-01-01', amount: -100 },
    { date: '2026-01-01', amount: 110 },
  ]) - 0.1) < 1e-8);
  assert.equal(xirr([
    { date: '2025-01-01', amount: -100 },
    { date: '2025-01-01', amount: 110 },
  ]), null);
});

test('wallet value asset types reflect positive historical positions by transaction date', () => {
  const assets = [
    { id: 'stock', name: 'Stock', cls: 'stocks' },
    { id: 'etf', name: 'ETF', cls: 'etf' },
    { id: 'crypto', name: 'Crypto', cls: 'crypto' },
  ];
  const txs = [
    { id: 'stock-buy', assetId: 'stock', kind: 'buy', amount: 100, date: '2025-05-01' },
    { id: 'stock-sell', assetId: 'stock', kind: 'sell', amount: 100, date: '2025-06-01' },
    { id: 'etf-buy', assetId: 'etf', kind: 'buy', amount: 50, date: '2025-06-05' },
    { id: 'stock-rebuy', assetId: 'stock', kind: 'buy', amount: 20, date: '2025-06-08' },
    { id: 'crypto-buy', assetId: 'crypto', kind: 'buy', amount: 30, date: '2025-06-11' },
  ];

  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-05-31'), ['stocks']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-06-07'), ['etf']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-06-10'), ['stocks', 'etf']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-06-11'), ['stocks', 'etf', 'crypto']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, ''), []);
});

test('historical purchases include earlier purchases and deposits, excluding later movements', () => {
  const deposits = [
    { id: 'deposit-1', kind: 'deposit', amount: 242, date: '2025-05-01' },
    { id: 'deposit-2', kind: 'deposit', amount: 80, date: '2025-06-01' },
  ];
  const firstPurchase = { id: 'buy-1', kind: 'buy', amount: 16, fees: 0, date: '2025-05-01' };
  const secondPurchase = { id: 'buy-2', kind: 'buy', amount: 20, fees: 0, date: '2025-06-02' };
  const portfolio = new Portfolio([], [firstPurchase, secondPurchase], [], deposits);

  assert.equal(cashLedgerValid(deposits, [firstPurchase], firstPurchase.date), true);
  assert.equal(cashLedgerValid(deposits, [firstPurchase, secondPurchase], secondPurchase.date), true);
  assert.equal(portfolio.cashBalance(new Date('2026-12-24T12:00:00').getTime()), 286);
  assert.equal(cashLedgerValid(deposits, [
    firstPurchase,
    secondPurchase,
    { id: 'later-buy', kind: 'buy', amount: 400, fees: 0, date: '2025-06-03' },
  ], secondPurchase.date), true);
  assert.equal(cashLedgerValid(deposits, [
    firstPurchase,
    secondPurchase,
    { id: 'later-buy', kind: 'buy', amount: 400, fees: 0, date: '2025-06-03' },
  ], '2025-06-03'), false);
});

test('cash validation accounts for withdrawals, fees, and dated transaction order', () => {
  const cashTxs = [
    { id: 'deposit-1', kind: 'deposit', amount: 500, date: '2025-01-01' },
    { id: 'withdraw-1', kind: 'withdraw', amount: 100, date: '2025-01-03' },
  ];
  const txs = [
    { id: 'buy-1', kind: 'buy', amount: 250, fees: 5, date: '2025-01-02' },
    { id: 'sell-1', kind: 'sell', amount: 50, fees: 2, date: '2025-01-04' },
    { id: 'buy-2', kind: 'buy', amount: 190, fees: 3, date: '2025-01-05' },
  ];

  assert.equal(cashLedgerValid(cashTxs, txs, '2025-01-05'), true);
  assert.equal(cashLedgerValid(cashTxs, [
    ...txs,
    { id: 'buy-3', kind: 'buy', amount: 1, fees: 0, date: '2025-01-06' },
  ], '2025-01-06'), false);
  assert.equal(cashLedgerValid(cashTxs, txs, '2025-01-02'), true);
});

test('portfolio cash and return include investment settlements without double-counting contributions', () => {
  const portfolio = new Portfolio(
    [{ id: 'apple', name: 'Apple', cls: 'stocks' }],
    [
      { id: 'buy-1', assetId: 'apple', kind: 'buy', amount: 400, fees: 10, date: '2025-01-02' },
      { id: 'sell-1', assetId: 'apple', kind: 'sell', amount: 100, fees: 5, date: '2025-01-03' },
    ],
    [{ id: 'valuation-1', date: '2025-01-04', values: { stocks: 450 } }],
    [{ id: 'deposit-1', kind: 'deposit', amount: 1000, date: '2025-01-01' }],
  );

  const summary = portfolio.summary(new Date('2025-01-04T12:00:00').getTime());
  assert.equal(portfolio.cashBalance(new Date('2025-01-04T12:00:00').getTime()), 685);
  assert.equal(summary.value, 1135);
  assert.equal(summary.invested, 1000);
  assert.equal(summary.totalGain, 135);
  assert.equal(summary.ret, 0.135);
});

test('portfolio series includes only recorded wallet valuation dates within the selected range', () => {
  const today = new Date();
  const todayKey = isoDay(today);
  const yearStart = new Date(today.getFullYear(), 0, 1);
  const previousYearDay = new Date(yearStart);
  previousYearDay.setDate(previousYearDay.getDate() - 1);
  const previousYearKey = isoDay(previousYearDay);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowKey = isoDay(tomorrow);
  const portfolio = new Portfolio(
    [{ id: 'stock', name: 'Stock', cls: 'stocks' }],
    [],
    [
      { id: 'before-ytd', date: previousYearKey, values: { stocks: 100 } },
      { id: 'today-first', date: todayKey, values: { stocks: 120 } },
      { id: 'today-second', date: todayKey, values: { stocks: 130 } },
      { id: 'future', date: tomorrowKey, values: { stocks: 200 } },
    ],
    [{ id: 'deposit', kind: 'deposit', amount: 10, date: previousYearKey }],
  );

  const all = portfolio.series('All');
  assert.deepEqual(all.map((point) => isoDay(new Date(point.t))), [
    previousYearKey,
    todayKey,
    todayKey,
  ]);
  assert.deepEqual(all.map((point) => point.t), [
    tsOf(previousYearKey),
    tsOf(todayKey),
    tsOf(todayKey),
  ]);
  assert.deepEqual(all.map((point) => point.v), [110, 130, 140]);
  assert.deepEqual(portfolio.series('YTD').map((point) => point.v), [130, 140]);
  assert.ok(all.every((point) => point.i === 10));
});

test('portfolio series includes historical return and cash for each recorded valuation', () => {
  const portfolio = new Portfolio(
    [
      { id: 'stock', name: 'Stock', cls: 'stocks' },
      { id: 'crypto', name: 'Crypto', cls: 'crypto' },
    ],
    [
      { id: 'stock-buy', assetId: 'stock', kind: 'buy', amount: 80, fees: 2, date: '2025-05-10' },
      { id: 'crypto-buy', assetId: 'crypto', kind: 'buy', amount: 100, fees: 1, date: '2025-06-15' },
    ],
    [
      { id: 'may', date: '2025-05-31', values: { stocks: 95 } },
      { id: 'june', date: '2025-06-30', values: { stocks: 95, crypto: 105 } },
      { id: 'july-incomplete', date: '2025-07-31', values: { stocks: 94 } },
    ],
    [
      { id: 'may-deposit', kind: 'deposit', amount: 100, date: '2025-05-01' },
      { id: 'june-deposit', kind: 'deposit', amount: 200, date: '2025-06-01' },
    ],
  );
  const points = portfolio.series('All');

  assert.equal(portfolio.summary(tsOf('2025-05-31')).totalGain, 0);
  assert.deepEqual(points.map(({ t, v, i, gain, ret, cash }) => ({ t, v, i, gain, ret, cash })), [
    { t: tsOf('2025-05-31'), v: 113, i: 100, gain: 13, ret: 0.13, cash: 18 },
    { t: tsOf('2025-06-30'), v: 317, i: 300, gain: 17, ret: 17 / 300, cash: 117 },
    { t: tsOf('2025-07-31'), v: 211, i: 300, gain: null, ret: null, cash: 117 },
  ]);
});

test('monthly returns use historical wallet valuations and skip months without a consecutive baseline', () => {
  const portfolio = new Portfolio(
    [
      { id: 'stock', name: 'Stock', cls: 'stocks' },
      { id: 'crypto', name: 'Crypto', cls: 'crypto' },
    ],
    [
      { id: 'stock-buy-may', assetId: 'stock', kind: 'buy', amount: 242, fees: 0, date: '2025-05-01' },
      { id: 'stock-buy-june', assetId: 'stock', kind: 'buy', amount: 80, fees: 0, date: '2025-06-02' },
    ],
    [
      { id: 'august', date: '2025-08-31', values: { stocks: 400 } },
      { id: 'june', date: '2025-06-30', values: { stocks: 302 } },
      { id: 'may', date: '2025-05-31', values: { stocks: 214 } },
    ],
    [
      { id: 'may-deposit', kind: 'deposit', amount: 242, date: '2025-05-01' },
      { id: 'june-deposit', kind: 'deposit', amount: 80, date: '2025-06-01' },
    ],
  );

  assert.equal(portfolio.summary(tsOf('2025-05-31')).totalGain, 0);
  assert.deepEqual(portfolio.monthlyReturns().map((record) => ({
    monthKey: record.monthKey,
    walletValuation: record.walletValuation,
    cashBalance: record.cashBalance,
    totalInvested: record.totalInvested,
    cumulativeGain: record.cumulativeGain,
    monthlyReturn: record.monthlyReturn,
  })), [
    { monthKey: '2025-05', walletValuation: 214, cashBalance: 0, totalInvested: 242, cumulativeGain: -28, monthlyReturn: -28 },
    { monthKey: '2025-06', walletValuation: 302, cashBalance: 0, totalInvested: 322, cumulativeGain: -20, monthlyReturn: 8 },
    { monthKey: '2025-08', walletValuation: 400, cashBalance: 0, totalInvested: 322, cumulativeGain: 78, monthlyReturn: null },
  ]);
});

test('monthly returns include cash and avoid treating sales held as cash as losses', () => {
  const portfolio = new Portfolio(
    [{ id: 'stock', name: 'Stock', cls: 'stocks' }],
    [
      { id: 'buy', assetId: 'stock', kind: 'buy', amount: 800, fees: 0, date: '2025-01-02' },
      { id: 'sell', assetId: 'stock', kind: 'sell', amount: 100, fees: 0, date: '2025-02-10' },
    ],
    [
      { id: 'january', date: '2025-01-31', values: { stocks: 800 } },
      { id: 'february', date: '2025-02-28', values: { stocks: 700 } },
      { id: 'march', date: '2025-03-31', values: { stocks: 750 } },
    ],
    [{ id: 'deposit', kind: 'deposit', amount: 1000, date: '2025-01-01' }],
  );

  assert.deepEqual(portfolio.monthlyReturns().map((record) => ({
    monthKey: record.monthKey,
    walletValuation: record.walletValuation,
    cashBalance: record.cashBalance,
    cumulativeGain: record.cumulativeGain,
    monthlyReturn: record.monthlyReturn,
  })), [
    { monthKey: '2025-01', walletValuation: 800, cashBalance: 200, cumulativeGain: 0, monthlyReturn: 0 },
    { monthKey: '2025-02', walletValuation: 700, cashBalance: 300, cumulativeGain: 0, monthlyReturn: 0 },
    { monthKey: '2025-03', walletValuation: 750, cashBalance: 300, cumulativeGain: 50, monthlyReturn: 50 },
  ]);
});

test('cash withdrawals reduce net contributions but are not portfolio losses', () => {
  const portfolio = new Portfolio([], [], [], [
    { id: 'deposit-1', kind: 'deposit', amount: 1000, date: '2025-01-01' },
    { id: 'withdraw-1', kind: 'withdraw', amount: 100, date: '2025-01-03' },
  ]);

  const summary = portfolio.summary(new Date('2025-01-04T12:00:00').getTime());
  assert.equal(summary.value, 900);
  assert.equal(summary.invested, 900);
  assert.equal(summary.totalGain, 0);
  assert.equal(summary.ret, 0);
});

test('overall return uses full net contributions rather than date-weighted contributions', () => {
  const portfolio = new Portfolio(
    [{ id: 'stock', name: 'Stock', cls: 'stocks' }],
    [{ id: 'buy', assetId: 'stock', kind: 'buy', amount: 5083.3, fees: 0, date: '2025-08-01' }],
    [{ id: 'valuation', date: '2026-12-24', values: { stocks: 4755.48 } }],
    [
      { id: 'deposit-1', kind: 'deposit', amount: 3000, date: '2025-05-01' },
      { id: 'deposit-2', kind: 'deposit', amount: 2083.3, date: '2025-08-01' },
    ],
  );

  const summary = portfolio.summary(new Date('2026-12-24T12:00:00'));
  assert.equal(summary.invested, 5083.3);
  assert.ok(Math.abs(summary.totalGain - (-327.82)) < 1e-9);
  assert.ok(Math.abs(summary.ret - (-327.82 / 5083.3)) < 1e-12);
});
