// Firebase for the sync (0.27.0): Authentication (e-mail + password) and Firestore, through their REST APIs —
// no SDK (one code path for Android WebView, Electron and the browser; request() goes around CORS there).
// Config = settings `fbApiKey`, `fbProject` (gist; full builds bake them). The Firebase web key is not a secret:
// it only names the project, the rules (firebase/firestore.rules) protect the data.
// Emulator for tests: settings `fbEmulator` = "127.0.0.1:9099,127.0.0.1:8080" (auth, firestore).
import { request, HttpError } from './api/http';
import { read, write, settings } from './store';
import { opKey, type Op } from './syncdata';
import { t, uiLang } from './i18n';

const AUTH = 'fb-auth';

export interface FbAuth {
  uid: string;
  email: string;
  refresh: string;
  id: string; // ID token
  exp: number; // ms
}

export const fbConfigured = () => !!settings().fbApiKey.trim() && !!settings().fbProject.trim();
export const fbUser = (): FbAuth | null => read<FbAuth | null>(AUTH, null);
export const fbSignOut = () => localStorage.removeItem(AUTH);

function hosts() {
  const emu = (settings().fbEmulator || '').trim();
  if (emu) {
    const [a, f] = emu.split(',');
    return {
      auth: `http://${a}/identitytoolkit.googleapis.com/v1`,
      token: `http://${a}/securetoken.googleapis.com/v1`,
      store: `http://${f}/v1`,
    };
  }
  return {
    auth: 'https://identitytoolkit.googleapis.com/v1',
    token: 'https://securetoken.googleapis.com/v1',
    store: 'https://firestore.googleapis.com/v1',
  };
}
const key = () => settings().fbApiKey.trim();
const project = () => settings().fbProject.trim();
const docs = () => `projects/${project()}/databases/(default)/documents`;

/** Firebase's error code from an HttpError (EMAIL_EXISTS, INVALID_LOGIN_CREDENTIALS, …). */
export function fbCode(e: unknown): string {
  if (e instanceof HttpError) {
    try {
      const m = JSON.parse(e.body)?.error;
      return String(m?.message || m?.status || '').split(' ')[0];
    } catch {
      /* not JSON */
    }
  }
  return '';
}

/** A message for the user, in Ukrainian. */
export function fbMessage(e: unknown): string {
  const c = fbCode(e);
  const known: Record<string, string> = {
    EMAIL_EXISTS: t('Акаунт з цією поштою вже є — увійди'),
    INVALID_LOGIN_CREDENTIALS: t('Неправильна пошта або пароль'),
    INVALID_PASSWORD: t('Неправильна пошта або пароль'),
    EMAIL_NOT_FOUND: t('Неправильна пошта або пароль'),
    INVALID_EMAIL: t('Це не схоже на адресу пошти'),
    WEAK_PASSWORD: t('Пароль закороткий: щонайменше 6 символів'),
    MISSING_PASSWORD: t('Введи пароль'),
    TOO_MANY_ATTEMPTS_TRY_LATER: t('Забагато спроб, спробуй пізніше'),
    USER_DISABLED: t('Цей акаунт вимкнено'),
    OPERATION_NOT_ALLOWED: t('Вхід за поштою вимкнено в Firebase'),
    PERMISSION_DENIED: t('Firebase не дозволив (правила доступу)'),
  };
  return known[c] || (e instanceof Error ? e.message : String(e));
}

function credentials(r: { localId?: string; user_id?: string; email?: string; refreshToken?: string; refresh_token?: string; idToken?: string; id_token?: string; expiresIn?: string; expires_in?: string }, email?: string): FbAuth {
  return {
    uid: String(r.localId || r.user_id),
    email: String(r.email || email || ''),
    refresh: String(r.refreshToken || r.refresh_token),
    id: String(r.idToken || r.id_token),
    exp: Date.now() + (Number(r.expiresIn || r.expires_in) || 3600) * 1000 - 60000,
  };
}

function keep(a: FbAuth): FbAuth {
  if (!write(AUTH, a)) throw new Error(t('Не вдалося зберегти зміни. Перевір вільне місце на пристрої.'));
  return a;
}

export async function fbSignUp(email: string, password: string): Promise<FbAuth> {
  const r = await request<any>(`${hosts().auth}/accounts:signUp?key=${key()}`, { method: 'POST', body: { email, password, returnSecureToken: true } });
  return keep(credentials(r, email));
}

export async function fbSignIn(email: string, password: string): Promise<FbAuth> {
  const r = await request<any>(`${hosts().auth}/accounts:signInWithPassword?key=${key()}`, { method: 'POST', body: { email, password, returnSecureToken: true } });
  return keep(credentials(r, email));
}

/** A refresh token from another device (the TV signed in through the phone). */
export async function fbUseRefresh(refresh: string, stop = () => false, email?: string): Promise<FbAuth> {
  const r = await request<any>(`${hosts().token}/token?key=${key()}`, {
    method: 'POST',
    body: { grant_type: 'refresh_token', refresh_token: refresh },
  });
  if (stop()) throw new Error(t('Вхід скасовано'));
  const a = credentials(r, email);
  if (!a.email) {
    // the e-mail isn't in the token answer: ask for it once
    try {
      const u = await request<any>(`${hosts().auth}/accounts:lookup?key=${key()}`, { method: 'POST', body: { idToken: a.id } });
      a.email = u.users?.[0]?.email || '';
    } catch {
      /* the name only */
    }
  }
  if (stop()) throw new Error(t('Вхід скасовано'));
  return keep(a);
}

export const fbResetPassword = (email: string) =>
  request(`${hosts().auth}/accounts:sendOobCode?key=${key()}`, { method: 'POST', body: { requestType: 'PASSWORD_RESET', email } });

/** A fresh ID token (they live an hour). A dead refresh token (account removed / password changed) → signed out. */
async function idToken(): Promise<string> {
  const a = fbUser();
  if (!a) throw new Error(t('Не виконано вхід'));
  if (Date.now() < a.exp) return a.id;
  try {
    return (await fbUseRefresh(a.refresh, () => fbUser()?.id !== a.id, a.email)).id;
  } catch (e) {
    if (fbUser()?.id === a.id && e instanceof HttpError && (e.status === 400 || e.status === 401 || e.status === 403)) {
      fbSignOut();
      window.dispatchEvent(new Event('lumo:signed-out')); // most syncs run unseen
      throw new Error(t('Вхід застарів — увійди знову'));
    }
    throw e;
  }
}

/* ---------------- Firestore values ---------------- */

/** Item id → document id: Firestore ids can't have "/" and must be short; base64url of "c id". */
export function docId(c: string, id: string): string {
  const bytes = new TextEncoder().encode(c + '\u0000' + id);
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** One sync item as Firestore fields (v = JSON text, so any value fits; s is set by the server). */
export function toFields(op: Op): Record<string, unknown> {
  const f: Record<string, unknown> = {
    c: { stringValue: op.c },
    id: { stringValue: op.id },
    t: { integerValue: String(Math.round(op.t)) },
  };
  if (op.del) f.del = { booleanValue: true };
  else f.v = { stringValue: JSON.stringify(op.v ?? null) };
  return f;
}

export function fromFields(f: any): (Op & { s: string }) | null {
  if (!f?.c?.stringValue || f.id?.stringValue === undefined) return null;
  const op: Op & { s: string } = {
    c: f.c.stringValue,
    id: f.id.stringValue,
    t: Number(f.t?.integerValue ?? f.t?.doubleValue ?? 0),
    s: f.s?.timestampValue || '',
  };
  if (f.del?.booleanValue) op.del = true;
  else {
    try {
      op.v = JSON.parse(f.v?.stringValue ?? 'null');
    } catch {
      return null;
    }
  }
  return op;
}

/* ---------------- items ---------------- */

const auth = async () => ({ Authorization: 'Bearer ' + (await idToken()) });

const CLOCK = 'sync-clock';
/** The server's time by this device: the newest change wins, so a wrong clock here must not decide. */
export const serverNow = () => Date.now() + read<number>(CLOCK, 0);

/** `readTime`: when the server answered a request sent at `sent`. */
function setClock(readTime: string | undefined, sent: number) {
  const off = Date.parse(readTime || '') - (sent + Date.now()) / 2;
  // under a minute it is the network as much as the clock
  if (Number.isFinite(off)) write(CLOCK, Math.abs(off) < 60000 ? 0 : Math.round(off));
}

/** Everything changed on the server after `since` (a server time; '' = all). */
export async function fbPull(since: string): Promise<(Op & { s: string })[]> {
  const u = fbUser()!;
  const where = since
    ? { fieldFilter: { field: { fieldPath: 's' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: since } } }
    : undefined;
  const headers = await auth();
  const sent = Date.now();
  const r = await request<any[]>(`${hosts().store}/${docs()}/users/${u.uid}:runQuery`, {
    method: 'POST',
    headers,
    body: { structuredQuery: { from: [{ collectionId: 'items' }], ...(where ? { where } : {}), orderBy: [{ field: { fieldPath: 's' } }] } },
    timeout: 30000,
  });
  setClock(r?.[0]?.readTime, sent); // there is one even when nothing is found
  const out: (Op & { s: string })[] = [];
  for (const x of r || []) {
    const it = x.document ? fromFields(x.document.fields) : null;
    if (it) out.push(it);
  }
  return out;
}

/**
 * A rejected batch is atomic. Only acknowledge a conflict if Firestore actually has
 * the same or a newer version. Return those winners for immediate reconciliation.
 */
export async function fbPush(ops: Op[]): Promise<Op[]> {
  const u = fbUser()!;
  const conflicts: Op[] = [];
  const headers = async () => {
    if (fbUser()?.uid !== u.uid) throw new Error(t('Не виконано вхід'));
    return auth();
  };
  const name = (op: Op) => `${docs()}/users/${u.uid}/items/${docId(op.c, op.id)}`;
  const one = (op: Op) => ({
    update: { name: name(op), fields: toFields(op) },
    updateTransforms: [{ fieldPath: 's', setToServerValue: 'REQUEST_TIME' }],
  });
  const commit = async (list: Op[]) =>
    request(`${hosts().store}/${docs()}:commit`, { method: 'POST', headers: await headers(), body: { writes: list.map(one) }, timeout: 30000 });
  const refused = (e: unknown): e is HttpError => e instanceof HttpError && (e.status === 403 || e.status === 400);
  let failure: HttpError | undefined;
  // Split a rejected batch to isolate a bad row. Stop on repeated individual
  // refusals so a service-wide failure cannot trigger hundreds of requests.
  let failures = 0;
  async function retry(list: Op[], error?: HttpError): Promise<void> {
    if (!list.length) return;
    if (!error) {
      try {
        await commit(list);
        return;
      } catch (e) {
        if (!refused(e)) throw e;
        error = e;
      }
    }
    if (list.length === 1) {
      failure = error;
      if (++failures >= 3) throw error;
      return;
    }
    const mid = Math.floor(list.length / 2);
    await retry(list.slice(0, mid));
    await retry(list.slice(mid));
  }
  for (let i = 0; i < ops.length; i += 400) {
    const part = ops.slice(i, i + 400);
    try {
      await commit(part);
    } catch (e) {
      if (!refused(e)) throw e;
      const rows = await request<any[]>(`${hosts().store}/${docs()}:batchGet`, {
        method: 'POST', headers: await headers(), body: { documents: part.map(name) }, timeout: 30000,
      });
      const stored = new Map<string, Op>();
      for (const row of rows) {
        const it = fromFields(row.found?.fields);
        if (it) stored.set(opKey(it), it);
      }
      const remaining = part.filter((op) => {
        const winner = stored.get(opKey(op));
        if (!winner || winner.t < op.t) return true;
        conflicts.push(winner);
        return false;
      });
      await retry(remaining, remaining.length === part.length ? e : undefined);
    }
  }
  // On partial failure the next pull acknowledges accepted rows.
  if (failure) throw failure;
  return conflicts;
}

/* ---------------- a TV signs in through a phone ---------------- */

export const TV_PAGE = 'https://istvikoo.github.io/lumo-tv/tv/';

function randomId(n = 32): string {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}

/**
 * The TV makes a random id and shows a QR code of the sign-in page with it (and the project, so the page
 * needs nothing of its own). The phone signs in there and leaves a refresh token under that id; the TV
 * takes it and removes it.
 */
export function tvPairing(): { url: string; code: string; wait: (stop: () => boolean) => Promise<FbAuth | null> } {
  const id = randomId();
  const url = `${TV_PAGE}#p=${id}&k=${encodeURIComponent(key())}&pr=${encodeURIComponent(project())}&l=${uiLang()}`;
  const wait = async (stop: () => boolean) => {
    const end = Date.now() + 15 * 60 * 1000;
    while (Date.now() < end && !stop()) {
      await new Promise((r) => setTimeout(r, 3000));
      if (stop()) return null;
      try {
        const d = await request<any>(`${hosts().store}/${docs()}/pairs/${id}?key=${key()}`, { timeout: 15000 });
        if (stop()) return null;
        const refresh = d?.fields?.token?.stringValue;
        if (!refresh) continue;
        request(`${hosts().store}/${docs()}/pairs/${id}?key=${key()}`, { method: 'DELETE' }).catch(() => {});
        return await fbUseRefresh(refresh, stop);
      } catch (e) {
        if (stop()) return null;
        if (!(e instanceof HttpError && (e.status === 404 || e.status === 403))) await new Promise((r) => setTimeout(r, 5000));
      }
    }
    return null;
  };
  return { url, code: id.slice(0, 6).toUpperCase(), wait };
}
