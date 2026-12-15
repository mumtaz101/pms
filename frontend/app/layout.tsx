import './globals.css';

export const metadata = { title: 'Demo Hotel PMS', description: 'Hotel PMS: front desk, folio, reservations and availability' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
