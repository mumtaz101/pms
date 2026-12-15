'use client';
import { ST_LABEL } from '@/lib/fmt';

const PILL: Record<string, string> = {
  in_house: 'bg-[#1e3a8a] text-white',
  confirmed: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
  tentative: 'bg-amber-50 text-amber-800 border border-amber-200',
  checked_out: 'bg-slate-100 text-slate-600 border border-slate-300',
  cancelled: 'bg-rose-50 text-rose-700 border border-rose-200',
  no_show: 'bg-rose-50 text-rose-700 border border-rose-200',
};

export function StatusPill({ status }: { status: string }) {
  return <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${PILL[status] || 'bg-slate-100'}`}>{ST_LABEL[status] || status}</span>;
}

export function VipTag({ vip }: { vip?: string | null }) {
  return vip ? <span className="ml-1 px-1.5 py-0.5 bg-amber-100 text-amber-900 rounded text-[9px] font-bold">{vip}</span> : null;
}

/** White page header card: title + subtitle on the left, actions on the right. */
export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="bg-white border border-[#e2e8f0] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
      <div>
        <h1 className="text-sm font-bold text-[#0f172a] uppercase tracking-wide">{title}</h1>
        {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** KPI with a coloured left border (dashboard). */
export function KpiTile({ label, value, sub, border }: { label: string; value: React.ReactNode; sub: string; border: string }) {
  return (
    <div className={`bg-white border border-[#e2e8f0] border-l-4 ${border} rounded-xl p-3 shadow-sm`}>
      <div className="text-[10px] font-bold uppercase text-slate-500">{label}</div>
      <div className="text-lg font-bold font-mono text-[#0f172a] mt-0.5">{value}</div>
      <div className="text-[10px] text-slate-400 mt-0.5">{sub}</div>
    </div>
  );
}

/** KPI with a tag on the right (reservations, in-house). */
export function KpiTag({ label, value, tag, tone }: { label: string; value: React.ReactNode; tag: string; tone: 'emerald' | 'amber' | 'blue' | 'slate' | 'rose' }) {
  const t = {
    emerald: ['text-emerald-700', 'bg-emerald-50 text-emerald-700'],
    amber: ['text-amber-700', 'bg-amber-50 text-amber-800'],
    blue: ['text-[#1e3a8a]', 'bg-blue-50 text-[#1e3a8a]'],
    slate: ['text-slate-800', 'bg-slate-100 text-slate-700'],
    rose: ['text-rose-700', 'bg-rose-50 text-rose-700'],
  }[tone];
  return (
    <div className="bg-white border border-[#e2e8f0] rounded-xl p-3.5 flex items-center justify-between shadow-sm gap-2">
      <div><span className="text-[10px] font-bold uppercase text-slate-500 block">{label}</span><strong className={`text-lg font-mono ${t[0]}`}>{value}</strong></div>
      <span className={`px-2.5 py-1 rounded-md text-[10px] font-bold whitespace-nowrap ${t[1]}`}>{tag}</span>
    </div>
  );
}

export const btn = {
  pri: 'px-3.5 py-1.5 rounded-lg bg-[#1e3a8a] hover:bg-blue-800 text-white text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none',
  sec: 'px-3 py-1.5 rounded-lg border border-[#cbd5e1] bg-white hover:bg-slate-50 text-xs font-semibold text-[#0f172a] disabled:opacity-40 disabled:pointer-events-none',
  dark: 'px-3 py-1.5 rounded-lg bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-semibold',
  ok: 'px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none',
  bad: 'px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-medium',
  light: 'px-2.5 py-1.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-slate-100 text-[#0f172a] text-xs font-semibold',
  ghost: 'px-2.5 py-1.5 rounded-lg border border-[#e2e8f0] bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium',
};

export const field = 'w-full h-9 border border-[#cbd5e1] rounded-lg px-3 text-xs text-[#0f172a] bg-white focus:outline-none focus:border-[#1e3a8a] disabled:bg-slate-50 disabled:text-slate-500';
export const label = 'block text-[11px] font-semibold text-slate-700 mb-1';

/** Dark-header table card. */
export function DarkCard({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-[#e2e8f0] rounded-xl overflow-hidden shadow-sm">
      <div className="px-4 py-2.5 bg-[#0f172a] text-white flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider">{title}</span>{right}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}

export const thLight = 'bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] uppercase text-slate-600';
export const thDark = 'bg-[#0f172a] text-white text-[11px] uppercase tracking-wider';

/** Modal frame with the dark header of the mockup. */
export function Dialog({ title, onClose, children, width = 'max-w-3xl', head }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; width?: string; head?: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-slate-900/65 flex items-center justify-center z-50 p-3 sm:p-4 overflow-y-auto" role="dialog" aria-modal="true"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`bg-white border border-[#e2e8f0] rounded-xl shadow-2xl ${width} w-full overflow-hidden my-auto`}>
        <div className="bg-[#0f172a] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3"><h3 className="text-xs font-bold uppercase tracking-wider">{title}</h3></div>
          <div className="flex items-center gap-3">{head}<button type="button" onClick={onClose} className="text-slate-300 hover:text-white font-bold text-sm" aria-label="Close">✕</button></div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Empty({ cols, text }: { cols: number; text: string }) {
  return <tr><td colSpan={cols} className="text-center py-6 text-slate-500">{text}</td></tr>;
}

export function ErrBox({ msg }: { msg: string }) {
  return msg ? <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-3 py-2 text-xs font-medium whitespace-pre-line">{msg}</div> : null;
}
