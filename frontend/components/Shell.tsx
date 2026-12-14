'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from '@/lib/session';
import { fdy } from '@/lib/fmt';
import { Toaster, toast } from '@/lib/toast';

const NAV = [
  { href: '/availability', label: 'Availability & rates', perm: 'availability.view', icon: '▦' },
  { href: '/reservations/new', label: 'New booking', perm: 'reservations.create', icon: '＋' },
  { href: '/reservations', label: 'Reservation list', perm: 'reservations.view', icon: '☰' },
  { href: '/setup', label: 'Property setup', perm: 'setup.view', icon: '⚙' },
];
const ROLE: Record<string, string> = { admin: 'Admin', duty_manager: 'Duty Manager', reservations: 'Reservations', front_office: 'Front Office' };

export function Shell({ children }: { children: React.ReactNode }) {
  const { me, property, setPid, can, logout } = useSession();
  const path = usePathname();
  const active = (h: string) => (h === '/reservations' ? path === h || /^\/reservations\/\d+/.test(path) : path.startsWith(h));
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
        <button className="btn sm ghost-w" onClick={logout}>Sign out</button>
      </header>
      <nav className="side-nav" aria-label="Reservations">
        <div className="nav-h">Reservations</div>
        {NAV.map((n) => can(n.perm)
          ? <Link key={n.href} href={n.href} className={active(n.href) ? 'on' : ''}><span>{n.icon}</span>{n.label}</Link>
          : <a key={n.href} className="off" title="No access" onClick={() => toast('No access')}><span>{n.icon}</span>{n.label}</a>)}
      </nav>
      <main className="main">{children}</main>
      <Toaster />
    </div>
  );
}
