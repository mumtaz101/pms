// All business dates are plain 'YYYY-MM-DD' strings; departure dates are exclusive.
const DAY = 86400000;
const RE = /^\d{4}-\d{2}-\d{2}$/;

export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && RE.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));

export const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

export const diffDays = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);

/** Nights from arrival (incl.) to departure (excl.). */
export const nightsOf = (arrival: string, departure: string) => {
  const out: string[] = [];
  for (let d = arrival; d < departure; d = addDays(d, 1)) out.push(d);
  return out;
};

/** Friday and Saturday nights use the weekend rate. */
export const isWeekend = (iso: string) => {
  const w = new Date(iso + 'T00:00:00Z').getUTCDay();
  return w === 5 || w === 6;
};

export const round2 = (n: number) => Math.round(n * 100) / 100;
