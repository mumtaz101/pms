'use client';
import { NextModule } from '@/components/NextModule';
export default function Page() {
  return <NextModule title="Reports & Night Audit" sub="End-of-day audit, business date roll and management reports."
    points={['Night audit checklist (no-shows, room charge posting, balance check)', 'Roll the business date', 'Occupancy and revenue forecast', 'Arrivals, departures and in-house lists', 'Manager flash report (ADR, RevPAR, occupancy)', 'Export to CSV and print']} />;
}
