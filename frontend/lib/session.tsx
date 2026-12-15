'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api';

export interface Property { id: number; code: string; name: string; city: string; business_date: string; role: string; permissions: string[] }
export interface Me { id: number; email: string; name: string; is_admin: boolean; properties: Property[] }

interface Session {
  me: Me | null; property: Property | null; pid: number;
  setPid: (id: number) => void; can: (perm: string) => boolean; reload: () => Promise<void>; logout: () => void;
}
const Ctx = createContext<Session | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [pid, setPidState] = useState(0);

  const reload = useCallback(async () => {
    if (!getToken()) { location.href = '/login'; return; }
    const m = await api<Me>('/auth/me');
    setMe(m);
    const saved = Number(localStorage.getItem('pms_pid'));
    setPidState(m.properties.some((p) => p.id === saved) ? saved : m.properties[0]?.id || 0);
  }, []);

  useEffect(() => { reload().catch(() => undefined); }, [reload]);

  const setPid = (id: number) => { localStorage.setItem('pms_pid', String(id)); setPidState(id); };
  const property = me?.properties.find((p) => p.id === pid) || null;
  const can = (perm: string) => !!property?.permissions.includes(perm);
  const logout = () => { setToken(null); location.href = '/login'; };

  if (!me) return <div className="flex-1 flex items-center justify-center text-xs text-slate-500">Loading…</div>;
  if (!property) return <div className="flex-1 flex items-center justify-center text-xs text-slate-600">No property is given to your user. Ask an admin.</div>;
  return <Ctx.Provider value={{ me, property, pid, setPid, can, reload, logout }}>{children}</Ctx.Provider>;
}
