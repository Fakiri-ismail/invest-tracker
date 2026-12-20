// Local portfolio cache with change notifications for remote synchronization.

const KEY = 'investtrack.v2';
const LEGACY_KEY = 'investtrack.v1';

export function defaultCurrency() {
  return 'EUR';
}

function blank() {
  return { assets: [], txs: [], valuations: [], updatedAt: 0, settings: { currency: defaultCurrency() } };
}

function localSettings(settings = {}) {
  const cleaned = { ...settings };
  delete cleaned.googleClientId;
  delete cleaned.driveConnected;
  delete cleaned.lastSyncAt;
  return { ...blank().settings, ...cleaned, currency: 'EUR' };
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && Array.isArray(raw.assets) && Array.isArray(raw.txs) && Array.isArray(raw.valuations)) {
      return { ...blank(), ...raw, settings: localSettings(raw.settings) };
    }
    const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY));
    if (legacy?.settings) {
      return { ...blank(), settings: localSettings(legacy.settings) };
    }
  } catch { /* corrupted or unavailable storage: start empty */ }
  return blank();
}

let data = load();
const listeners = new Set();

export const get = () => data;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode */ }
}

/**
 * Save after the user changed portfolio data (touch = true, notifies sync),
 * or after changing device-only settings (touch = false, nothing is synced).
 */
export function save({ touch = true } = {}) {
  if (touch) data.updatedAt = Date.now();
  persist();
  if (touch) listeners.forEach((fn) => fn());
}

/** Replace everything because the user asked for it (demo, wipe, file import). */
export function replaceAll(next) {
  data = { ...blank(), ...next, settings: localSettings(next.settings) };
  save();
}

/** Apply a remote copy while preserving this device's settings and avoiding a sync loop. */
export function restoreData(remote) {
  data = {
    ...blank(),
    assets: remote.assets,
    txs: remote.txs,
    valuations: remote.valuations,
    updatedAt: remote.updatedAt || Date.now(),
    settings: localSettings({ ...data.settings, ...(remote.settings || {}) }),
  };
  persist();
}

export const hasData = (d = data) => d.assets.length > 0;

/** What gets backed up: portfolio data only, never device settings or tokens. */
export function snapshot() {
  return {
    app: 'InvestTrack',
    version: 2,
    updatedAt: data.updatedAt || Date.now(),
    exportedAt: new Date().toISOString(),
    assets: data.assets,
    txs: data.txs,
    valuations: data.valuations,
    settings: { currency: 'EUR' },
  };
}

export function uid() {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Validates an imported/cloud backup. Throws on bad input. */
export function parseBackup(text) {
  const d = typeof text === 'string' ? JSON.parse(text) : text;
  if (!d || d.version !== 2 || !Array.isArray(d.assets) || !Array.isArray(d.txs) || !Array.isArray(d.valuations)) {
    throw new Error('Not a version 2 InvestTrack backup');
  }
  if (d.assets.some((asset) => !asset || typeof asset.id !== 'string' ||
    typeof asset.name !== 'string' || !asset.name.trim() ||
    typeof asset.cls !== 'string' || !asset.cls.trim())) {
    throw new Error('Backup contains invalid assets');
  }
  const ids = new Set(d.assets.map((asset) => asset.id));
  for (const t of d.txs) {
    if (!t || typeof t.id !== 'string' || !ids.has(t.assetId) || typeof t.date !== 'string' ||
      !Number.isFinite(Date.parse(t.date)) || !['buy', 'sell'].includes(t.kind) ||
      !Number.isFinite(t.amount) || t.amount < 0 || !Number.isFinite(t.fees) || t.fees < 0) {
      throw new Error('Backup contains invalid transactions');
    }
  }
  for (const valuation of d.valuations) {
    if (!valuation || typeof valuation.id !== 'string' || typeof valuation.date !== 'string' ||
      !Number.isFinite(Date.parse(valuation.date)) || !valuation.values || typeof valuation.values !== 'object' ||
      Array.isArray(valuation.values) ||
      Object.values(valuation.values).some((value) => !Number.isFinite(value) || value < 0)) {
      throw new Error('Backup contains invalid wallet valuations');
    }
  }
  return d;
}
