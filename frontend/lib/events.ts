// Small app-wide events: open the booking dialog from anywhere, and tell pages that data changed.
export interface BookingPrefill { room_type_id?: number; rate_plan_id?: number; arrival?: string; departure?: string; room_id?: number | null }

export const openBooking = (opts: { prefill?: BookingPrefill; existing?: any } = {}) =>
  window.dispatchEvent(new CustomEvent('pms-booking', { detail: opts }));

export const dataChanged = () => window.dispatchEvent(new Event('pms-changed'));

export function onDataChanged(fn: () => void) {
  window.addEventListener('pms-changed', fn);
  return () => window.removeEventListener('pms-changed', fn);
}
