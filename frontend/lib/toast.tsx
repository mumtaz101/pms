'use client';
import { useEffect, useState } from 'react';

type Tone = 'info' | 'success' | 'warn';
export const toast = (msg: string, tone: Tone = 'info') => window.dispatchEvent(new CustomEvent('pms-toast', { detail: { msg, tone } }));

/** Bottom-right toasts as in the mockup. */
export function Toaster() {
  const [items, setItems] = useState<{ id: number; msg: string; tone: Tone }[]>([]);
  useEffect(() => {
    const h = (e: Event) => {
      const { msg, tone } = (e as CustomEvent).detail;
      const id = Date.now() + Math.random();
      setItems((x) => [...x, { id, msg, tone }]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3200);
    };
    window.addEventListener('pms-toast', h);
    return () => window.removeEventListener('pms-toast', h);
  }, []);
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 pointer-events-none" role="status">
      {items.map((i) => (
        <div key={i.id} className={`pointer-events-auto ${i.tone === 'success' ? 'bg-emerald-900 border-emerald-500' : i.tone === 'warn' ? 'bg-amber-900 border-amber-500' : 'bg-[#0f172a] border-blue-400'} text-white border px-3.5 py-2 rounded shadow-lg text-xs font-medium flex items-center gap-2`}>
          <span className="text-blue-300">●</span><span>{i.msg}</span>
        </div>))}
    </div>
  );
}
