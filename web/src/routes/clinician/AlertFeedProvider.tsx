import { useQuery as useRestQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useQuery, useSubscription } from 'urql';

import { AlertFeedContext, type AlertFeed } from './AlertFeedContext';
import { mergeAlerts } from './mergeAlerts';
import { AlertRaisedSubscription, PatientListQuery } from '@/api/graphql/documents/patients';
import type { AlertFieldsFragment } from '@/api/graphql/generated/graphql';
import { errorFromGraphQL } from '@/api/problem';
import { AlertStatus, alertView, alerts as alertService, toApiError, type AlertView } from '@/api/grpc/telemetry';
import { useNavigate } from '@tanstack/react-router';
import { t, tEnum } from '@/i18n';

const MAX_ALERTS = 60;
/** The history is read again on this period and when the window regains focus. */
const HISTORY_REFRESH_MS = 20_000;

const fromGraphQL = (alert: AlertFieldsFragment): AlertView => ({
  id: alert.id,
  patientId: alert.patientId,
  patientName: alert.patient.fullName,
  type: alert.type,
  risk: alert.risk,
  status: alert.status,
  message: alert.message,
  raisedAt: alert.raisedAt,
  interventionId: alert.intervention?.id,
});

/**
 * One alert feed for the whole clinician space, fed by two protocols:
 *  - gRPC-Web unary `AlertService.ListAlerts` for the alerts already active when the page opens;
 *  - the GraphQL subscription `alertRaised` over SSE for everything raised afterwards.
 * A single SSE connection serves every screen (browsers cap HTTP/1.1 connections per origin at six).
 */
export function AlertFeedProvider({ children }: { children: ReactNode }) {
  const history = useRestQuery({
    queryKey: ['telemetry', 'alerts', 'open'],
    // Alerts acknowledged or resolved elsewhere (another clinician, the orchestrator) must not stay "active" here.
    refetchInterval: HISTORY_REFRESH_MS,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      try {
        const response = await alertService.listAlerts({ statuses: [AlertStatus.ACTIVE, AlertStatus.ACKNOWLEDGED], pageSize: 50 });
        return { alerts: response.alerts.map(alertView), fetchedAt: Date.now() };
      } catch (error) {
        throw toApiError(error);
      }
    },
  });

  // Names for the alerts that came from gRPC, which only carries patient ids.
  const [names] = useQuery({ query: PatientListQuery, variables: { first: 50 } });
  const nameOf = useMemo(
    () => new Map((names.data?.patients.edges ?? []).map((edge) => [edge.node.id, edge.node.fullName])),
    [names.data],
  );

  const [subscription] = useSubscription<{ alertRaised: AlertFieldsFragment }, AlertView[]>(
    { query: AlertRaisedSubscription, variables: {} },
    (previous = [], event) => [fromGraphQL(event.alertRaised), ...previous].slice(0, MAX_ALERTS),
  );

  const liveAlerts = subscription.data;
  const navigate = useNavigate();
  const announced = useRef<string | null>(null);
  useEffect(() => {
    const newest = liveAlerts?.[0];
    if (!newest || announced.current === newest.id) return;
    announced.current = newest.id;
    toast.error(`${tEnum('enums.alertType', newest.type)} — ${newest.patientName ?? ''}`, {
      description: newest.message,
      duration: 12_000,
      action: {
        label: t('clinician.alerts.openPatient'),
        onClick: () => void navigate({ to: '/soignant/patients/$patientId', params: { patientId: newest.patientId } }),
      },
    });
  }, [liveAlerts, navigate]);

  const { data: historyAlerts, error: historyError, refetch: refetchHistory } = history;
  const feed = useMemo<AlertFeed>(() => {
    return {
      alerts: mergeAlerts(liveAlerts ?? [], historyAlerts, nameOf, MAX_ALERTS),
      live: subscription.fetching && !subscription.error,
      historyError,
      liveError: subscription.error ? errorFromGraphQL(subscription.error) : null,
      retry: () => void refetchHistory(),
    };
  }, [liveAlerts, historyAlerts, historyError, refetchHistory, nameOf, subscription.fetching, subscription.error]);

  return <AlertFeedContext.Provider value={feed}>{children}</AlertFeedContext.Provider>;
}
