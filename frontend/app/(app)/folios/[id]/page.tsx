'use client';
import { useParams } from 'next/navigation';
import { FolioView } from '@/components/FolioView';

export default function FolioPage() {
  const { id } = useParams<{ id: string }>();
  return <FolioView id={id} />;
}
