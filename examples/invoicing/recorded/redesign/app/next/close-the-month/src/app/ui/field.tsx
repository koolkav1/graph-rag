import type { ReactNode } from 'react';

/** A visible label around the control it is given. */
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm text-text-muted">
      {label}
      {children}
    </label>
  );
}
