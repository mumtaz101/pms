'use client';
import Link from 'next/link';
import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { fdy } from '@/lib/fmt';
import { Toaster, toast } from '@/lib/toast';
import { Modal } from '@/components/Modal';

const NAV = [
  {
    group: 'Front Office', items: [
      { href: '/frontdesk', label: 'Check-in / Check-out', perm: 'frontdesk.view', icon: '⇄' },
      { href: '/folios', label: 'Guest folios', perm: 'folio.view', icon: '₨' },
      { href: '/house-accounts', label: 'House accounts', perm: 'folio.view', icon: '⌂' },
      { href: '/night-audit', label: 'Night audit', perm: 'frontdesk.view', icon: '☾' },
    ],
  },
  {
    group: 'Reservations', items: [
      { href: '/availability', label: 'Availability & rates', perm: 'availability.view', icon: '▦' },
      { href: '/reservations/new', label: 'New booking', perm: 'reservations.create', icon: '＋' },
      { href: '/reservations', label: 'Reservation list', perm: 'reservations.view', icon: '☰' },
    ],
  },
  {
    group: 'Setup', items: [
      { href: '/charge-codes', label: 'Charge codes & outlets', perm: 'folio.view', icon: '#' },
      { href: '/setup', label: 'Property setup', perm: 'setup.view', icon: '⚙' },
    ],
  },
];
const ROLE: Record<string, string> = { admin: 'Admin', duty_manager: 'Duty Manager', reservations: 'Reservations', front_office: 'Front Office' };

function PinDialog({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const save = async () => {
    try { await api('/auth/pin', { method: 'POST', body: { password, pin } }); toast('PIN saved'); onClose(); }
    catch (e: any) { setErr(e.message); }
  };
  return (
    <Modal title="My PIN" onClose={onClose} foot={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" onClick={save}>Save PIN</button></>}>
      <p className="full muted">Managers use their PIN to approve reversals and refunds. 4 to 6 digits.</p>
      <label>Your password<input className="inp" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
      <label>New PIN<input className="inp" type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete="off" /></label>
      {err && <div className="err full">{err}</div>}
    </Modal>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { me, property, setPid, can, logout } = useSession();
  const path = usePathname();
  const [pin, setPin] = useState(false);
  const active = (h: string) =>
    h === '/reservations' ? path === h || /^\/reservations\/\d+/.test(path)
      : h === '/folios' ? path === h || (path.startsWith('/folios/') && !path.includes('house'))
        : path.startsWith(h);
  return (
    <div className="app">
      <header className="top">
        <div className="brand"><span className="logo">DH</span> Demo Hotel <small>PMS</small></div>
        <select className="propsel" value={property!.id} onChange={(e) => setPid(Number(e.target.value))} aria-label="Property">
          {me!.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="bdate" title="Business date">Business date <b>{fdy(property!.business_date)}</b></span>
        <span className="sp" />
        <span className="who">{me!.name} · <i>{ROLE[property!.role] || property!.role}</i></span>
        <button className="btn sm ghost-w" onClick={() => setPin(true)}>My PIN</button>
        <button className="btn sm ghost-w" onClick={logout}>Sign out</button>
      </header>
      <nav className="side-nav" aria-label="Main">
        {NAV.map((g) => (
          <div key={g.group} className="nav-g">
            <div className="nav-h">{g.group}</div>
            {g.items.map((n) => can(n.perm)
              ? <Link key={n.href} href={n.href} className={active(n.href) ? 'on' : ''}><span>{n.icon}</span>{n.label}</Link>
              : <a key={n.href} className="off" title="No access" onClick={() => toast('No access')}><span>{n.icon}</span>{n.label}</a>)}
          </div>
        ))}
      </nav>
      <main className="main">{children}</main>
      {pin && <PinDialog onClose={() => setPin(false)} />}
      <Toaster />
    </div>
  );
}
