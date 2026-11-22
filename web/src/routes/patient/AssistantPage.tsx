import { useMutation } from '@tanstack/react-query';
import { SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type SyntheticEvent, type KeyboardEvent } from 'react';

import { ai, type AssistantToolCall } from '@/api/rest/ai';
import { useAuth } from '@/auth/AuthContext';
import { DELEGATE_AI_SCOPE } from '@/auth/oidc';
import { ErrorNotice } from '@/components/ErrorNotice';
import { SourceBadge } from '@/components/SourceBadge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { PageHeader } from '@/components/ui/layout';
import { t, tEnum } from '@/i18n';
import { cn } from '@/lib/cn';

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: AssistantToolCall[];
  generatedBy?: 'LLM' | 'RULES';
  model?: string;
}

const SUGGESTIONS = ['patient.assistant.suggestion1', 'patient.assistant.suggestion2', 'patient.assistant.suggestion3'] as const;

/**
 * Patient assistant. Each turn goes to the AI copilot, which acts as an MCP client with the patient's own
 * (exchanged) token; the tools it called are shown under each answer so nothing happens out of sight.
 */
export function AssistantPage() {
  const auth = useAuth();
  // Least privilege: the token only lets the copilot act for the patient once the patient has asked for it.
  if (!auth.claims.scopes?.includes(DELEGATE_AI_SCOPE)) {
    return (
      <div className="max-w-3xl">
        <PageHeader title={t('patient.assistant.title')} lead={t('patient.assistant.lead')} />
        <div className="border border-line bg-surface p-5">
          <p className="max-w-[62ch]">{t('patient.assistant.activationLead')}</p>
          <Button className="mt-4" onClick={() => auth.signIn(undefined, { delegateAi: true })}>
            {t('patient.assistant.activate')}
          </Button>
        </div>
      </div>
    );
  }
  return <AssistantChat />;
}

function AssistantChat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [disclaimer, setDisclaimer] = useState<string>(t('patient.assistant.disclaimer'));
  const conversationId = useRef<string | undefined>(undefined);
  const logEnd = useRef<HTMLDivElement>(null);

  const mutation = useMutation({
    mutationFn: (message: string) => ai.sendAssistantMessage(message, conversationId.current),
    onSuccess: (response) => {
      conversationId.current = response.conversationId;
      setDisclaimer(response.disclaimer);
      setTurns((previous) => [
        ...previous,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: response.reply.content,
          toolCalls: response.toolCalls,
          generatedBy: response.generatedBy,
          model: response.model,
        },
      ]);
    },
  });

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [turns.length, mutation.isPending]);

  const send = (message: string) => {
    const text = message.trim();
    if (text === '' || mutation.isPending) return;
    setTurns((previous) => [...previous, { id: crypto.randomUUID(), role: 'user', content: text }]);
    setDraft('');
    mutation.mutate(text);
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    send(draft);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send(draft);
    }
  };

  return (
    <div className="flex min-h-[calc(100dvh-10rem)] max-w-3xl flex-col">
      <PageHeader title={t('patient.assistant.title')} lead={t('patient.assistant.lead')} />

      <div role="log" aria-live="polite" aria-label={t('patient.assistant.conversation')} className="flex-1 space-y-5">
        {turns.length === 0 ? (
          <div>
            <p className="text-sm text-ink-soft">{t('patient.assistant.tryAsking')}</p>
            <ul className="mt-3 flex flex-col items-start gap-2">
              {SUGGESTIONS.map((key) => (
                <li key={key}>
                  <Button variant="secondary" className="h-auto py-2 text-left whitespace-normal" onClick={() => send(t(key))}>
                    {t(key)}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {turns.map((turn) => (
          <article key={turn.id} className={cn('max-w-[62ch]', turn.role === 'user' ? 'ml-auto' : '')}>
            <p className="mb-1 text-xs text-ink-soft">{t(turn.role === 'user' ? 'patient.assistant.you' : 'patient.assistant.assistant')}</p>
            <div className={cn('border px-4 py-3 whitespace-pre-wrap', turn.role === 'user' ? 'border-blouse/30 bg-blouse-wash' : 'border-line bg-surface')}>
              {turn.content}
            </div>
            {turn.role === 'assistant' ? (
              <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2 text-xs text-ink-soft">
                {turn.generatedBy ? <SourceBadge source={turn.generatedBy} model={turn.model} /> : null}
                {turn.toolCalls && turn.toolCalls.length > 0 ? (
                  <ul className="space-y-1" aria-label={t('patient.assistant.tools')}>
                    {turn.toolCalls.map((call, index) => (
                      <li key={`${call.tool}-${index}`}>
                        <span className={call.status === 'FAILED' ? 'text-news-3' : 'text-ok'}>
                          {t(call.status === 'FAILED' ? 'patient.assistant.toolFailed' : 'patient.assistant.toolSucceeded')}
                        </span>{' '}
                        {tEnum('patient.assistant.toolNames', call.tool)}
                        {call.summary ? ` — ${call.summary}` : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </article>
        ))}

        {mutation.isPending ? <p className="text-sm text-ink-soft">{t('patient.assistant.thinking')}</p> : null}
        {mutation.isError ? <ErrorNotice error={mutation.error} /> : null}
        <div ref={logEnd} />
      </div>

      <form onSubmit={submit} className="sticky bottom-20 mt-6 border-t border-line bg-paper pt-4 lg:bottom-0 lg:pb-4">
        <label htmlFor="assistant-message" className="sr-only">
          {t('patient.assistant.message')}
        </label>
        <div className="flex items-end gap-3">
          <Textarea
            id="assistant-message"
            value={draft}
            rows={2}
            maxLength={2000}
            placeholder={t('patient.assistant.placeholder')}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            className="min-h-0 flex-1 resize-none"
          />
          <Button type="submit" disabled={draft.trim() === '' || mutation.isPending}>
            <SendHorizontal aria-hidden />
            {t('patient.assistant.send')}
          </Button>
        </div>
        <p className="mt-2 text-xs text-ink-soft">{disclaimer}</p>
      </form>
    </div>
  );
}
