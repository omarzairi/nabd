import { Check, Copy } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { t } from '@/i18n';
import { cn } from '@/lib/cn';

interface WireBlockProps {
  /** What this payload is, e.g. "SOAP 1.1" or "FHIR R5". */
  label: string;
  /** Media type or other wire detail shown next to the label. */
  meta?: ReactNode;
  content: string;
  className?: string;
  /** Maximum height before the block scrolls. */
  maxHeight?: string;
}

/** A wire payload exactly as transmitted (XML, JSON, base64 Protobuf), scrollable, keyboard-focusable and copyable. */
export function WireBlock({ label, meta, content, className, maxHeight = '24rem' }: WireBlockProps) {
  const [copied, setCopied] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied; the text stays selectable.
    }
  };

  return (
    <figure className={cn('flex min-w-0 flex-col border border-line bg-surface', className)}>
      <figcaption className="flex items-center justify-between gap-3 border-b border-line bg-paper px-3 py-1.5">
        <span className="min-w-0 truncate text-xs">
          <span className="font-semibold">{label}</span>
          {meta ? <span className="ml-2 font-mono text-ink-soft">{meta}</span> : null}
        </span>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex shrink-0 items-center gap-1 rounded-(--radius-control) px-1.5 py-0.5 text-xs text-ink-soft hover:bg-blouse-wash hover:text-ink"
        >
          {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          <span aria-live="polite">{copied ? t('app.copied') : t('app.copy')}</span>
        </button>
      </figcaption>
      {/* Scrollable regions must be reachable from the keyboard. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <pre tabIndex={0} aria-label={label} className="wire flex-1 p-3" style={{ maxHeight }}>
        {content}
      </pre>
    </figure>
  );
}

export const prettyJson = (value: unknown): string => JSON.stringify(value, null, 2);
