const isDate = (value) => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`));

export function validatePortfolio(value) {
  if (!value || value.app !== 'InvestTrack' || value.version !== 2 ||
    !Array.isArray(value.assets) || !Array.isArray(value.txs) || !Array.isArray(value.valuations)) {
    throw new Error('Invalid InvestTrack portfolio format.');
  }
  if (value.assets.some((asset) => !asset || typeof asset.id !== 'string' || !asset.id ||
    typeof asset.name !== 'string' || !asset.name.trim() || asset.name.length > 60 ||
    typeof asset.cls !== 'string' || !asset.cls.trim() || asset.cls.length > 40 ||
    (asset.isActive !== undefined && typeof asset.isActive !== 'boolean'))) {
    throw new Error('Portfolio contains an invalid asset.');
  }
  const assetIds = new Set(value.assets.map((asset) => asset.id));
  if (assetIds.size !== value.assets.length) throw new Error('Portfolio contains duplicate asset IDs.');
  const assetNames = new Set(value.assets.map((asset) => asset.name.toLowerCase()));
  if (assetNames.size !== value.assets.length) throw new Error('Portfolio contains duplicate asset names.');
  if (value.txs.some((tx) => !tx || typeof tx.id !== 'string' || !tx.id ||
    !assetIds.has(tx.assetId) || !['buy', 'sell'].includes(tx.kind) || !isDate(tx.date) ||
    !Number.isFinite(tx.amount) || tx.amount < 0 || !Number.isFinite(tx.fees) || tx.fees < 0 ||
    (tx.note !== undefined && (typeof tx.note !== 'string' || tx.note.length > 500)))) {
    throw new Error('Portfolio contains an invalid transaction.');
  }
  if (value.valuations.some((valuation) => !valuation || typeof valuation.id !== 'string' ||
    !valuation.id || !isDate(valuation.date) || !valuation.values ||
    typeof valuation.values !== 'object' || Array.isArray(valuation.values) ||
    Object.values(valuation.values).some((amount) => !Number.isFinite(amount) || amount < 0))) {
    throw new Error('Portfolio contains an invalid wallet valuation.');
  }
  const cashTxs = value.cashTxs ?? [];
  if (!Array.isArray(cashTxs) || cashTxs.some((transaction) => !transaction ||
    typeof transaction.id !== 'string' || !transaction.id ||
    !['deposit', 'withdraw'].includes(transaction.kind) || !isDate(transaction.date) ||
    !Number.isFinite(transaction.amount) || transaction.amount <= 0 ||
    (transaction.note !== undefined &&
      (typeof transaction.note !== 'string' || transaction.note.length > 500)))) {
    throw new Error('Portfolio contains invalid cash activity.');
  }
  let cashBalance = 0;
  let cashDate = '';
  let dailyCashChange = 0;
  for (const transaction of [...cashTxs].sort((a, b) => a.date.localeCompare(b.date))) {
    if (cashDate && transaction.date !== cashDate) {
      cashBalance += dailyCashChange;
      if (cashBalance < 0) throw new Error('Portfolio contains a cash withdrawal that exceeds the balance.');
      dailyCashChange = 0;
    }
    cashDate = transaction.date;
    dailyCashChange += transaction.kind === 'deposit' ? transaction.amount : -transaction.amount;
  }
  if (cashBalance + dailyCashChange < 0) {
    throw new Error('Portfolio contains a cash withdrawal that exceeds the balance.');
  }
  if (!Number.isFinite(value.updatedAt) || value.updatedAt < 0) {
    throw new Error('Portfolio contains an invalid update timestamp.');
  }
  const payload = {
    app: 'InvestTrack',
    version: 2,
    updatedAt: value.updatedAt,
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : new Date().toISOString(),
    assets: value.assets.map((asset) => ({ ...asset, isActive: asset.isActive ?? true })),
    txs: value.txs,
    cashTxs,
    valuations: value.valuations,
    settings: { currency: 'EUR' },
  };
  if (JSON.stringify(payload).length > 1_000_000) throw new Error('Portfolio exceeds the 1 MB size limit.');
  return payload;
}

export function toRelationalRecords(value) {
  const portfolio = validatePortfolio(value);
  const assetTypes = new Set(portfolio.assets.map((asset) => asset.cls));
  const assetNameById = new Map(portfolio.assets.map((asset) => [asset.id, asset.name]));
  portfolio.valuations.forEach((valuation) => {
    Object.keys(valuation.values).forEach((type) => assetTypes.add(type));
  });

  return {
    assetTypes: [...assetTypes].map((id) => ({ id })),
    assets: portfolio.assets.map((asset) => ({
      asset_id: asset.name,
      asset_type_id: asset.cls,
      is_active: asset.isActive,
    })),
    transactions: portfolio.txs.map((transaction) => ({
      id: transaction.id,
      asset_id: assetNameById.get(transaction.assetId),
      transaction_type: transaction.kind,
      amount: transaction.amount,
      fees: transaction.fees,
      transaction_date: transaction.date,
    })),
    cashOperations: portfolio.cashTxs.map((operation) => ({
      id: operation.id,
      operation_type: operation.kind,
      amount: operation.amount,
      operation_date: operation.date,
    })),
    valuations: portfolio.valuations.map((valuation, sort_order) => ({
      id: valuation.id,
      valuation_date: valuation.date,
      sort_order,
    })),
    valuationValues: portfolio.valuations.flatMap((valuation) =>
      Object.entries(valuation.values).map(([asset_type_id, value_eur]) => ({
        valuation_id: valuation.id,
        asset_type_id,
        value_eur,
      }))),
  };
}

export function fromRelationalRows({ state, assets, transactions, cashOperations, valuations, valuationValues }) {
  const valuesByValuation = new Map(valuations.map((valuation) => [valuation.id, {}]));
  const dateOnly = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  for (const row of valuationValues) {
    const values = valuesByValuation.get(row.valuation_id);
    if (!values) throw new Error('Database contains a value for an unknown wallet valuation.');
    values[row.asset_type_id] = Number(row.value_eur);
  }

  const updatedAt = state.updated_at instanceof Date
    ? state.updated_at.getTime()
    : new Date(state.updated_at).getTime();
  if (!Number.isFinite(updatedAt)) throw new Error('Database contains an invalid update timestamp.');

  return {
    app: 'InvestTrack',
    version: 2,
    updatedAt,
    exportedAt: new Date().toISOString(),
    assets: assets.map((asset) => ({
      id: asset.asset_id,
      name: asset.asset_id,
      cls: asset.asset_type_id,
      isActive: asset.is_active,
    })),
    txs: transactions.map((transaction) => ({
      id: transaction.id,
      assetId: transaction.asset_id,
      kind: transaction.transaction_type,
      amount: Number(transaction.amount),
      fees: Number(transaction.fees),
      date: dateOnly(transaction.transaction_date),
    })),
    cashTxs: cashOperations.map((operation) => ({
      id: operation.id,
      kind: operation.operation_type,
      amount: Number(operation.amount),
      date: dateOnly(operation.operation_date),
    })),
    valuations: valuations.map((valuation) => ({
      id: valuation.id,
      date: dateOnly(valuation.valuation_date),
      values: valuesByValuation.get(valuation.id),
    })),
    settings: { currency: 'EUR' },
  };
}
