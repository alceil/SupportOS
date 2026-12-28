// The iframe document. Chat arrives in Phase 4 and the embed script in Phase 14.
export default function WidgetPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-1 p-6 text-center">
      <h1 className="text-base font-semibold">Support chat</h1>
      <p className="text-sm opacity-70">Chat is not available yet.</p>
    </main>
  );
}
