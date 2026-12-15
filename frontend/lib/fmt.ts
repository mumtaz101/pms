const DAY = 86400000;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const d = (iso: string) => new Date(iso + 'T00:00:00Z');

export const addDays = (iso: string, n: number) => new Date(d(iso).getTime() + n * DAY).toISOString().slice(0, 10);
export const diffDays = (a: string, b: string) => Math.round((d(b).getTime() - d(a).getTime()) / DAY);
export const fd = (iso: string) => String(d(iso).getUTCDate()).padStart(2, '0') + ' ' + MON[d(iso).getUTCMonth()];
export const fdy = (iso: string) => (iso ? fd(iso) + ' ' + d(iso).getUTCFullYear() : '');
export const dow = (iso: string) => DOW[d(iso).getUTCDay()];
export const isWE = (iso: string) => { const w = d(iso).getUTCDay(); return w === 5 || w === 6; };
export const pk = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('en-US'));
export const money = (n: number | null | undefined, cur = 'PKR') => (n === null || n === undefined ? '–' : cur + ' ' + pk(n));

export const STATUS: Record<string, { label: string; cls: string }> = {
  tentative: { label: 'Tentative', cls: 'tn' },
  confirmed: { label: 'Confirmed', cls: 'cf' },
  in_house: { label: 'In house', cls: 'ih' },
  checked_out: { label: 'Checked out', cls: 'co' },
  cancelled: { label: 'Cancelled', cls: 'cx' },
  no_show: { label: 'No-show', cls: 'cx' },
};

/** Mockup money format: "Rs. 24,500". */
export const rs = (n: number | null | undefined) => 'Rs. ' + Math.round(Number(n || 0)).toLocaleString('en-US');
/** 15-Dec-2026 */
export const dmy = (iso: string) => (iso ? `${String(d(iso).getUTCDate()).padStart(2, '0')}-${MON[d(iso).getUTCMonth()]}-${d(iso).getUTCFullYear()}` : '');
/** API status -> mockup label (IN-HOUSE, CONFIRMED, ...). */
export const ST_LABEL: Record<string, string> = {
  tentative: 'TENTATIVE', confirmed: 'CONFIRMED', in_house: 'IN-HOUSE', checked_out: 'CHECKED-OUT', cancelled: 'CANCELLED', no_show: 'NO-SHOW',
};
