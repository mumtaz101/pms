// Small fetch wrapper. Token lives in localStorage; 401 sends the user to /login.
export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any) { super(message); }
}

export const getToken = () => (typeof window === 'undefined' ? null : localStorage.getItem('pms_token'));
export const setToken = (t: string | null) => (t ? localStorage.setItem('pms_token', t) : localStorage.removeItem('pms_token'));

export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const token = getToken();
  const r = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const body = await r.json().catch(() => null);
  if (r.status === 401 && !path.startsWith('/auth/login')) {
    setToken(null);
    if (typeof window !== 'undefined' && !location.pathname.startsWith('/login')) location.href = '/login';
  }
  if (!r.ok) {
    const m = body?.message;
    throw new ApiError(r.status, Array.isArray(m) ? m.join('\n') : typeof m === 'string' ? m : m?.message || 'Request failed', body);
  }
  return body as T;
}
