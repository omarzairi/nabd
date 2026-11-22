import { ListChecks, Sparkles } from 'lucide-react';

import { Badge } from '@/components/ui/layout';
import { tEnum } from '@/i18n';

/**
 * Tells the reader who wrote a text: the language model (always reviewed by a clinician) or the
 * deterministic rule-based fallback used when the model is unavailable.
 */
export function SourceBadge({ source, model }: { source: 'LLM' | 'RULES'; model?: string | null }) {
  const Icon = source === 'LLM' ? Sparkles : ListChecks;
  return (
    <Badge tone={source === 'LLM' ? 'info' : 'neutral'}>
      <Icon className="size-3.5" aria-hidden />
      {tEnum('enums.briefingSource', source)}
      {source === 'LLM' && model ? <span className="font-mono font-normal">{model}</span> : null}
    </Badge>
  );
}
