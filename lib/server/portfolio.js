const isDate = (value) => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`));

export function validatePortfolio(value) {
  if (!value || value.app !== 'InvestTrack' || value.version !== 2 ||
    !Array.isArray(value.assets) || !Array.isArray(value.txs) || !Array.isArray(value.valuations)) {
    throw new Error('Invalid InvestTrack portfolio format.');
  }
  if (value.assets.some((asset) => !asset || typeof asset.id !== 'string' || !asset.id ||
    typeof asset.name !== 'string' || !asset.name.trim() || asset.name.length > 60 ||
    typeof asset.cls !== 'string' || !asset.cls.trim() || asset.cls.length > 40)) {
    throw new Error('Portfolio contains an invalid asset.');
  }
  const assetIds = new Set(value.assets.map((asset) => asset.id));
  if (assetIds.size !== value.assets.length) throw new Error('Portfolio contains duplicate asset IDs.');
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
  if (!Number.isFinite(value.updatedAt) || value.updatedAt < 0) {
    throw new Error('Portfolio contains an invalid update timestamp.');
  }
  const payload = {
    app: 'InvestTrack',
    version: 2,
    updatedAt: value.updatedAt,
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : new Date().toISOString(),
    assets: value.assets,
    txs: value.txs,
    valuations: value.valuations,
    settings: { currency: 'EUR' },
  };
  if (JSON.stringify(payload).length > 1_000_000) throw new Error('Portfolio exceeds the 1 MB size limit.');
  return payload;
}
