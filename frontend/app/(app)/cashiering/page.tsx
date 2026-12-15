'use client';
import { NextModule } from '@/components/NextModule';
export default function Page() {
  return <NextModule title="Folio & Cashiering" sub="Guest folios, charge and payment posting, invoices and settlement."
    points={['Post charges with charge codes (room, F&B, laundry, minibar...)', 'Take payments: cash, card, bank transfer, city ledger', 'Folio A / B split and routing', 'Service charge 10% and sales tax 16% per charge code', 'Reversal with manager PIN and reason', 'Invoice print, email and WhatsApp']} />;
}
