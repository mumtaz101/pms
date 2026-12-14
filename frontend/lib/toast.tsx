'use client';
import { useEffect, useState } from 'react';

export const toast = (msg: string) => window.dispatchEvent(new CustomEvent('pms-toast', { detail: msg }));

export function Toaster() {
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let t: any;
    const h = (e: Event) => { setMsg((e as CustomEvent).detail); clearTimeout(t); t = setTimeout(() => setMsg(''), 3200); };
    window.addEventListener('pms-toast', h);
    return () => window.removeEventListener('pms-toast', h);
  }, []);
  return <div className={'toast' + (msg ? ' show' : '')} role="status">{msg}</div>;
}
