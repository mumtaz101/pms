import { api } from './api';

/** Confirm a tentative booking: same booking, status confirmed. */
export async function confirmTentative(pid: number, id: number) {
  const r = await api(`/p/${pid}/reservations/${id}`);
  const lines = r.lines.filter((l: any) => l.status === 'active').map((l: any) => ({
    room_type_id: l.room_type_id, rate_plan_id: l.rate_plan_id, arrival: l.arrival, departure: l.departure, adults: l.adults, children: l.children, room_id: l.room_id }));
  await api(`/p/${pid}/reservations/${id}`, { method: 'PUT', body: { ...r, status: 'confirmed', lines } });
}
