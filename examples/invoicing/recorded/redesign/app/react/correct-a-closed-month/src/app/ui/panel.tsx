import { type ReactNode, useId } from 'react';

/** A titled section of a screen; its title names it for assistive technology. */
export function Panel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const heading = useId();
  return (
    <section
      aria-labelledby={heading}
      className="mt-6 flex flex-col gap-3 rounded-panel border border-border-subtle bg-surface-panel p-4"
    >
      <h2 id={heading} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}
