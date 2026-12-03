import type { ReactNode } from 'react';

/** The screens' action button: submits its form, and is disabled while busy. */
export function Button({
  children,
  busy = false,
}: {
  children: ReactNode;
  busy?: boolean;
}) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="rounded-control bg-brand-primary px-3 py-1 font-semibold text-surface-panel disabled:opacity-50"
    >
      {children}
    </button>
  );
}
