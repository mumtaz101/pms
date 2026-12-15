'use client';
import { NextModule } from '@/components/NextModule';
export default function Page() {
  return <NextModule title="Group Reservations & Allotment Blocks" sub="Corporate, wedding and tour group blocks with cut-off dates and rooming lists."
    points={['Create group block (company, contact, rooms per night, cut-off date)', 'Pick up rooms from the block into individual reservations', 'Rooming list import and print', 'Release unsold rooms on the cut-off date', 'Group master folio and billing instructions', 'Group status: tentative, definite, cancelled']} />;
}
