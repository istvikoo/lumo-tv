// Firebase for the sync (0.27.0): Authentication (e-mail + password) and Firestore, through their REST APIs —
// no SDK (one code path for Android WebView, Electron and the browser; request() goes around CORS there).
// Config = settings `fbApiKey`, `fbProject` (gist; full builds bake them). The Firebase web key is not a secret:
// it only names the project, the rules (firebase/firestore.rules) protect the data.
// Emulator for tests: settings `fbEmulator` = "127.0.0.1:9099,127.0.0.1:8080" (auth, firestore).
import { request, HttpError } from './api/http';
import { read, write, settings } from './store';
import type { Op } from './syncdata';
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

function keep(r: { localId?: string; user_id?: string; email?: string; refreshToken?: string; refresh_token?: string; idToken?: string; id_token?: string; expiresIn?: string; expires_in?: string }, email?: string): FbAuth {
  const a: FbAuth = {
    uid: String(r.localId || r.user_id),
    email: String(r.email || email || fbUser()?.email || ''),
    refresh: String(r.refreshToken || r.refresh_token),
    id: String(r.idToken || r.id_token),
    exp: Date.now() + (Number(r.expiresIn || r.expires_in) || 3600) * 1000 - 60000,
  };
  write(AUTH, a);
  return a;
}

export async function fbSignUp(email: string, password: string): Promise<FbAuth> {
  const r = await request<any>(`${hosts().auth}/accounts:signUp?key=${key()}`, { method: 'POST', body: { email, password, returnSecureToken: true } });
  return keep(r, email);
}

export async function fbSignIn(email: string, password: string): Promise<FbAuth> {
  const r = await request<any>(`${hosts().auth}/accounts:signInWithPassword?key=${key()}`, { method: 'POST', body: { email, password, returnSecureToken: true } });
  return keep(r, email);
}

/** A refresh token from another device (the TV signed in through the phone). */
export async function fbUseRefresh(refresh: string): Promise<FbAuth> {
  const r = await request<any>(`${hosts().token}/token?key=${key()}`, {
    method: 'POST',
    body: { grant_type: 'refresh_token', refresh_token: refresh },
  });
  const a = keep(r);
  if (!a.email) {
    // the e-mail isn't in the token answer: ask for it once
    try {
      const u = await request<any>(`${hosts().auth}/accounts:lookup?key=${key()}`, { method: 'POST', body: { idToken: a.id } });
      a.email = u.users?.[0]?.email || '';
      write(AUTH, a);
    } catch {
      /* the name only */
    }
  }
  return a;
}

export const fbResetPassword = (email: string) =>
  request(`${hosts().auth}/accounts:sendOobCode?key=${key()}`, { method: 'POST', body: { requestType: 'PASSWORD_RESET', email } });

/** A fresh ID token (they live an hour). A dead refresh token (account removed / password changed) → signed out. */
async function idToken(): Promise<string> {
  const a = fbUser();
  if (!a) throw new Error(t('Не виконано вхід'));
  if (Date.now() < a.exp) return a.id;
  try {
    return (await fbUseRefresh(a.refresh)).id;
  } catch (e) {
    if (e instanceof HttpError && (e.status === 400 || e.status === 401 || e.status === 403)) {
      fbSignOut();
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

/** Everything changed on the server after `since` (a server time; '' = all). */
export async function fbPull(since: string): Promise<(Op & { s: string })[]> {
  const u = fbUser()!;
  const where = since
    ? { fieldFilter: { field: { fieldPath: 's' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: since } } }
    : undefined;
  const r = await request<any[]>(`${hosts().store}/${docs()}/users/${u.uid}:runQuery`, {
    method: 'POST',
    headers: await auth(),
    body: { structuredQuery: { from: [{ collectionId: 'items' }], ...(where ? { where } : {}), orderBy: [{ field: { fieldPath: 's' } }] } },
    timeout: 30000,
  });
  const out: (Op & { s: string })[] = [];
  for (const x of r || []) {
    const it = x.document ? fromFields(x.document.fields) : null;
    if (it) out.push(it);
  }
  return out;
}

/**
 * Write items (the newest wins: the rules refuse an older or equal `t`). A batch is all or nothing, so a refused
 * batch is retried one by one and the refused items are dropped: something newer is on the server already.
 */
export async function fbPush(ops: Op[]): Promise<void> {
  const u = fbUser()!;
  const one = (op: Op) => ({
    update: { name: `${docs()}/users/${u.uid}/items/${docId(op.c, op.id)}`, fields: toFields(op) },
    updateTransforms: [{ fieldPath: 's', setToServerValue: 'REQUEST_TIME' }],
  });
  const commit = async (list: Op[]) =>
    request(`${hosts().store}/${docs()}:commit`, { method: 'POST', headers: await auth(), body: { writes: list.map(one) }, timeout: 30000 });
  for (let i = 0; i < ops.length; i += 400) {
    const part = ops.slice(i, i + 400);
    try {
      await commit(part);
    } catch (e) {
      if (!(e instanceof HttpError && (e.status === 403 || e.status === 400))) throw e;
      for (const op of part) {
        try {
          await commit([op]);
        } catch (e2) {
          if (!(e2 instanceof HttpError && (e2.status === 403 || e2.status === 400))) throw e2;
        }
      }
    }
  }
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
        const refresh = d?.fields?.token?.stringValue;
        if (!refresh) continue;
        request(`${hosts().store}/${docs()}/pairs/${id}?key=${key()}`, { method: 'DELETE' }).catch(() => {});
        return await fbUseRefresh(refresh);
      } catch (e) {
        if (!(e instanceof HttpError && (e.status === 404 || e.status === 403))) await new Promise((r) => setTimeout(r, 5000));
      }
    }
    return null;
  };
  return { url, code: id.slice(0, 6).toUpperCase(), wait };
}
