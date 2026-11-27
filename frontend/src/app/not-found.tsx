import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto grid max-w-md gap-3 px-6 py-24 text-center">
      <h1 className="run-in text-2xl">Page not found</h1>
      <p className="text-sm text-ink-soft">The link may be old, or the item was deleted or belongs to another workspace.</p>
      <Link href="/" className="text-sm font-medium text-spot hover:underline">Go to Today</Link>
    </main>
  );
}
