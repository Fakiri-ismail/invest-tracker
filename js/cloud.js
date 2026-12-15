// Google Drive backup/sync using the hidden per-app folder ("appDataFolder").
// The app can only see the one file it creates there, never the rest of your Drive.
// Pure browser flow (Google Identity Services token model): no server, no secret.

import * as store from './store.js';
import { GOOGLE_CLIENT_ID } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'investtrack-data-v2.json';

let token = null;
let tokenExp = 0;
let pushTimer = null;
let running = false;

export const state = { kind: 'off', msg: '', at: store.get().settings.lastSyncAt || 0 };
const subs = new Set();
export const onStatus = (fn) => { subs.add(fn); return () => subs.delete(fn); };

function set(kind, msg = '') {
  state.kind = kind;
  state.msg = msg;
  subs.forEach((fn) => fn(state));
}

export const clientId = () => (store.get().settings.googleClientId || GOOGLE_CLIENT_ID || '').trim();
export const isConnected = () => !!store.get().settings.driveConnected && !!clientId();
export const hasToken = () => !!token && Date.now() < tokenExp - 60_000;

// ---- Google sign-in -----------------------------------------------------------

function loadGis() {
  return new Promise((resolve, reject) => {
    if (globalThis.google?.accounts?.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not reach Google (are you offline?)'));
    document.head.append(s);
  });
}

/** interactive=true must be called from a tap. interactive=false tries silently and may fail. */
async function getToken(interactive) {
  if (hasToken()) return token;
  const cid = clientId();
  if (!cid) throw new Error('Add your Google Client ID first');
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: cid,
      scope: SCOPE,
      callback: (r) => {
        if (r.error) return reject(Object.assign(new Error(r.error_description || r.error), { auth: true }));
        token = r.access_token;
        tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000;
        resolve(token);
      },
      error_callback: (e) => reject(Object.assign(new Error(e?.type === 'popup_closed' ? 'Sign-in was cancelled' : (e?.message || e?.type || 'Sign-in failed')), { auth: true })),
    });
    client.requestAccessToken(interactive ? {} : { prompt: 'none' });
  });
}

// ---- Drive REST ---------------------------------------------------------------

async function api(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
  if (res.status === 401) { token = null; throw Object.assign(new Error('Google session expired'), { auth: true }); }
  if (!res.ok) throw new Error(`Google Drive error ${res.status}`);
  return res;
}

async function findFile() {
  const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
  const res = await api(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&pageSize=1`);
  return (await res.json()).files?.[0] ?? null;
}

async function download(id) {
  return (await api(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`)).json();
}

async function upload(id, body) {
  const json = JSON.stringify(body);
  if (id) {
    await api(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: json,
    });
    return id;
  }
  const b = `it${Date.now()}`;
  const multipart =
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: FILE_NAME, parents: ['appDataFolder'] })}\r\n` +
    `--${b}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${b}--`;
  const res = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: multipart,
  });
  return (await res.json()).id;
}

// ---- Reconcile -----------------------------------------------------------------

function markSynced() {
  const s = store.get().settings;
  s.lastSyncAt = Date.now();
  state.at = s.lastSyncAt;
  store.save({ touch: false });
}

/**
 * Compares this device with the cloud copy and syncs.
 *  - interactive: user tapped (may open Google sign-in, may ask questions via `ask`).
 *  - ask(remoteInfo) -> Promise<'cloud'|'device'|'cancel'> is used when both sides have data and differ.
 * Returns 'uploaded' | 'restored' | 'same' | 'conflict' | 'cancelled'.
 */
export async function sync({ interactive = false, ask, force } = {}) {
  if (running) return 'same';
  running = true;
  clearTimeout(pushTimer);
  set('syncing', 'Syncing…');
  try {
    await getToken(interactive);
    const file = await findFile();
    const local = store.get();

    if (force === 'device') {
      await upload(file?.id ?? null, store.snapshot());
      markSynced(); set('ok');
      return 'uploaded';
    }

    if (!file) {
      if (store.hasData(local) || interactive) await upload(null, store.snapshot());
      markSynced(); set('ok');
      return 'uploaded';
    }

    const remote = store.parseBackup(await download(file.id));
    const remoteAt = remote.updatedAt || 0;
    const localAt = local.updatedAt || 0;

    if (!store.hasData(local) && store.hasData(remote)) {
      store.restoreData(remote); markSynced(); set('ok');
      return 'restored';
    }
    if (remoteAt === localAt) { markSynced(); set('ok'); return 'same'; }

    if (remoteAt > localAt) {
      // The cloud copy is newer. Never overwrite it silently.
      if (!ask) { set('conflict', 'A newer copy exists in Google Drive. Tap Sync now.'); return 'conflict'; }
      const choice = await ask({ remoteAt, localAt, remoteTx: remote.txs.length, localTx: local.txs.length });
      if (choice === 'cancel') { set('conflict', 'Not synced: the cloud copy is newer. Tap Sync now.'); return 'cancelled'; }
      if (choice === 'cloud') { store.restoreData(remote); markSynced(); set('ok'); return 'restored'; }
    }
    await upload(file.id, store.snapshot());
    markSynced(); set('ok');
    return 'uploaded';
  } catch (err) {
    if (err.auth) set('needs-auth', interactive ? err.message : 'Tap Sync now to reconnect Google Drive');
    else if (!navigator.onLine || /fetch|network|offline|reach/i.test(err.message)) set('dirty', 'Offline. Changes will sync when you are back online.');
    else set('error', err.message);
    return 'error';
  } finally {
    running = false;
  }
}

export async function connect({ ask } = {}) {
  const s = store.get().settings;
  s.driveConnected = true;
  store.save({ touch: false });
  const result = await sync({ interactive: true, ask });
  if (result === 'error') { s.driveConnected = false; store.save({ touch: false }); }
  return result;
}

export function disconnect() {
  try { if (token) globalThis.google?.accounts?.oauth2?.revoke?.(token, () => {}); } catch { /* ignore */ }
  token = null; tokenExp = 0;
  clearTimeout(pushTimer);
  const s = store.get().settings;
  s.driveConnected = false;
  delete s.lastSyncAt;
  store.save({ touch: false });
  set('off');
}

/** Called when the user changes data: upload shortly after, if possible without a popup. */
function schedulePush() {
  if (!isConnected()) return;
  set('dirty', 'Changes not synced yet');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    if (hasToken()) sync({ interactive: false });
    else set('needs-auth', 'Tap Sync now to save your latest changes to Google Drive');
  }, 2500);
}

export function init() {
  if (!isConnected()) return;
  set(store.get().updatedAt > (store.get().settings.lastSyncAt || 0) ? 'needs-auth' : 'ok',
    store.get().updatedAt > (store.get().settings.lastSyncAt || 0) ? 'Tap Sync now to save your latest changes to Google Drive' : '');
  // Best effort: silent sign-in (works only if the browser allows it without a tap).
  sync({ interactive: false });
}

store.subscribe(schedulePush);
window.addEventListener('online', () => { if (isConnected() && hasToken()) sync({ interactive: false }); });
