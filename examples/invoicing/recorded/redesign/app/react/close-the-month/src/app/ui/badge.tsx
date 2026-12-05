import type { ReactNode } from 'react';

/** A short label beside a value, such as an invoice's status. */
export function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-pill border border-border-subtle px-2 text-sm font-semibold">
      {children}
    </span>
  );
}
