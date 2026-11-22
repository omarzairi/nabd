import { ExternalLink } from 'lucide-react';

import { PageHeader } from '@/components/ui/layout';
import { config } from '@/config';
import { t, type MessageKey } from '@/i18n';

interface Tool {
  name: string;
  purpose: MessageKey;
  url: string;
}

/** Operations consoles. Their URLs come from the runtime configuration (`/config.js`), never from the build. */
const TOOLS: readonly Tool[] = [
  { name: 'Grafana', purpose: 'admin.tools.grafana', url: config.grafanaUrl },
  { name: 'Temporal UI', purpose: 'admin.tools.temporal', url: `${config.temporalUiUrl}/namespaces/nabd/workflows` },
  { name: 'Kafka UI', purpose: 'admin.tools.kafka', url: config.kafkaUiUrl },
  { name: 'Keycloak', purpose: 'admin.tools.keycloak', url: `${config.gatewayUrl}/auth/admin/nabd/console/` },
];

export function ToolsPage() {
  return (
    <>
      <PageHeader title={t('admin.tools.title')} lead={t('admin.tools.lead')} />
      <ul className="max-w-3xl divide-y divide-line border border-line bg-surface">
        {TOOLS.map((tool) => (
          <li key={tool.name}>
            <a
              href={tool.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-6 px-5 py-4 outline-offset-[-2px] hover:bg-blouse-wash"
            >
              <span>
                <span className="font-display text-base font-semibold">{tool.name}</span>
                <span className="block text-sm text-ink-soft">{t(tool.purpose)}</span>
                <span className="block font-mono text-xs text-ink-soft">{tool.url}</span>
              </span>
              <ExternalLink className="size-5 shrink-0 text-ink-soft" aria-hidden />
              <span className="sr-only">{t('admin.tools.newTab')}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
