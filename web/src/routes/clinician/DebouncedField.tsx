import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Field, Input } from '@/components/ui/form';

/**
 * Search field bound to a URL parameter: typing commits the trimmed text after a short pause, and the field
 * follows the URL when it changes on its own (back / forward navigation, a link).
 */
export function DebouncedField({ label, placeholder, value, onCommit, icon = false }: { label: string; placeholder: string; value: string; onCommit: (value: string) => void; icon?: boolean }) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Our last commit the URL has not reflected yet. When the URL catches up with it, that is not a navigation:
  // the newer text being typed and its pending commit are kept.
  const [awaited, setAwaited] = useState<string | null>(null);
  // The URL is the source of truth: when it changes without us (back / forward, a link), the field follows.
  const [seen, setSeen] = useState(value);
  const [navigations, setNavigations] = useState(0);
  if (seen !== value) {
    setSeen(value);
    setAwaited(null);
    if (value !== awaited) {
      setNavigations((count) => count + 1);
      if (draft.trim() !== value) setDraft(value);
    }
  }
  // A keystroke still waiting to be committed must not overwrite the URL the person just navigated to.
  useEffect(() => clearTimeout(timer.current), [navigations]);

  // The URL (and so the GraphQL query) follows the text 300 ms after the last keystroke.
  const onChange = (next: string): void => {
    setDraft(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const text = next.trim();
      setAwaited(text);
      onCommit(text);
    }, 300);
  };
  return (
    <Field label={label}>
      {(ids) => (
        <div className="relative">
          {icon ? <Search className="pointer-events-none absolute top-3 left-3 size-4 text-ink-soft" aria-hidden /> : null}
          <Input type="search" value={draft} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className={icon ? 'pl-9' : undefined} {...ids} />
        </div>
      )}
    </Field>
  );
}
