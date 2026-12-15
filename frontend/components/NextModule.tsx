'use client';
import Link from 'next/link';
import { PageHead, btn } from './ui';

/** Placeholder for modules that come after Reservations (same look as the mockup). */
export function NextModule({ title, sub, points }: { title: string; sub: string; points: string[] }) {
  return (
    <section className="space-y-4">
      <PageHead title={title} sub={sub}><Link href="/dashboard" className={btn.sec}>Back to Dashboard</Link></PageHead>
      <div className="bg-white border border-[#e2e8f0] rounded-xl p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">NEXT MODULE</span>
          <span className="text-xs text-slate-600">This screen is part of the next build phase. The layout follows the approved mockup.</span>
        </div>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">{points.map((p) => (
          <li key={p} className="bg-[#f8fafc] border border-[#e2e8f0] rounded-lg px-3 py-2 text-slate-700">{p}</li>))}</ul>
      </div>
    </section>
  );
}
