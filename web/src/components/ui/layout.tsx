import { LoaderCircle } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';

import { t } from '@/i18n';
import { cn } from '@/lib/cn';

/** Page title block: the h1 of every screen, with an optional lead sentence and actions. */
export function PageHeader({ title, lead, actions }: { title: string; lead?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div className="max-w-[68ch]">
        <h1 className="text-xl sm:text-2xl">{title}</h1>
        {lead ? <p className="mt-3 text-base text-ink-soft">{lead}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: string;
  aside?: ReactNode;
  /** Remove the inner padding (tables, diagrams that run edge to edge). */
  flush?: boolean;
}

/** Flat surface separated by a rule — the unit of layout. No shadow: depth is reserved for dialogs. */
export function Panel({ title, aside, flush = false, className, children, ...props }: PanelProps) {
  return (
    <section className={cn('border border-line bg-surface', className)} {...props}>
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          {aside}
        </div>
      ) : null}
      <div className={flush ? undefined : 'p-5'}>{children}</div>
    </section>
  );
}

export function Spinner({ label = t('app.loading'), className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={cn('flex items-center gap-2 text-sm text-ink-soft', className)}>
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-display text-base font-semibold">{title}</p>
      {children ? <div className="mx-auto mt-2 max-w-[52ch] text-sm text-ink-soft">{children}</div> : null}
    </div>
  );
}

/** Term/description pairs laid out as a two-column grid. */
export function Facts({ items, className }: { items: readonly (readonly [string, ReactNode])[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-6 gap-y-2.5 text-sm', className)}>
      {items.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-ink-soft">{term}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const TONES = {
  neutral: 'border-line-strong bg-paper text-ink',
  info: 'border-blouse/40 bg-blouse-wash text-blouse-deep',
  ok: 'border-ok/40 bg-ok/10 text-ok',
  warn: 'border-news-2 bg-news-2/15 text-ink',
  danger: 'border-news-3 bg-news-3-wash text-news-3',
} as const;

export function Badge({ tone = 'neutral', className, children }: { tone?: keyof typeof TONES; className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium', TONES[tone], className)}>
      {children}
    </span>
  );
}
