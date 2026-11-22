import { Link } from '@tanstack/react-router';

import type { AlertView } from '@/api/grpc/telemetry';
import { RiskChip } from '@/components/vitals/risk';
import { formatDateTime, t, tEnum } from '@/i18n';

interface AlertListProps {
  alerts: readonly AlertView[];
  /** Hide the patient name when the list already belongs to one patient. */
  showPatient?: boolean;
}

/** Alerts, most recent first. New entries slide in — the only motion in the feed. */
export function AlertList({ alerts, showPatient = true }: AlertListProps) {
  return (
    <ul className="divide-y divide-line">
      {alerts.map((alert) => (
        <li key={alert.id} className="animate-feed-in px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="font-medium">
              {tEnum('enums.alertType', alert.type)}
              {showPatient ? (
                <>
                  {' — '}
                  <Link
                    to="/soignant/patients/$patientId"
                    params={{ patientId: alert.patientId }}
                    className="text-blouse underline underline-offset-4 hover:text-blouse-deep"
                  >
                    {alert.patientName ?? t('clinician.alerts.unknownPatient')}
                  </Link>
                </>
              ) : null}
            </p>
            <RiskChip risk={alert.risk} />
          </div>
          <p className="mt-1 text-sm">{alert.message}</p>
          <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-ink-soft">
            <time dateTime={alert.raisedAt} className="tabular">
              {formatDateTime(alert.raisedAt)}
            </time>
            <span>{tEnum('enums.alertStatus', alert.status)}</span>
            {alert.interventionId ? (
              <Link
                to="/soignant/interventions/$interventionId"
                params={{ interventionId: alert.interventionId }}
                className="text-blouse underline underline-offset-4 hover:text-blouse-deep"
              >
                {t('clinician.alerts.openIntervention')}
              </Link>
            ) : null}
          </p>
        </li>
      ))}
    </ul>
  );
}
