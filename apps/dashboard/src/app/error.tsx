'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <h1 className="text-xl font-semibold">This page could not be loaded</h1>
      <button
        type="button"
        onClick={reset}
        className="mt-6 rounded-md border border-border bg-card px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring"
      >
        Try again
      </button>
    </main>
  );
}
