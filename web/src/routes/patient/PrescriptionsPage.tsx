import { useQuery } from '@tanstack/react-query';

import { practitionerName } from './AppointmentDialog';
import { portal, type Prescription } from '@/api/rest/portal';
import { usePatientId } from '@/auth/AuthContext';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Badge, EmptyState, PageHeader, Panel, Spinner } from '@/components/ui/layout';
import { formatDate, formatDateTime, t, tEnum } from '@/i18n';

export function PrescriptionsPage() {
  const patientId = usePatientId();
  const prescriptions = useQuery({ queryKey: ['portal', 'prescriptions', patientId], queryFn: () => portal.listPrescriptions(patientId) });
  const practitioners = useQuery({ queryKey: ['portal', 'practitioners'], queryFn: () => portal.listPractitioners(), staleTime: 300_000 });
  const prescriber = (id: string): string => practitionerName(practitioners.data?.find((practitioner) => practitioner.id === id));

  const sorted = [...(prescriptions.data ?? [])].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));

  return (
    <>
      <PageHeader title={t('patient.prescriptions.title')} lead={t('patient.prescriptions.lead')} />
      {prescriptions.isPending ? <Spinner /> : null}
      {prescriptions.isError ? <ErrorNotice error={prescriptions.error} onRetry={() => void prescriptions.refetch()} /> : null}
      {prescriptions.isSuccess && sorted.length === 0 ? <EmptyState title={t('patient.prescriptions.none')} /> : null}
      <div className="grid gap-6">
        {sorted.map((prescription) => (
          <PrescriptionPanel key={prescription.id} prescription={prescription} prescriber={prescriber(prescription.prescriberId)} />
        ))}
      </div>
    </>
  );
}

function PrescriptionPanel({ prescription, prescriber }: { prescription: Prescription; prescriber: string }) {
  return (
    <Panel
      flush
      title={t('patient.prescriptions.issued', { date: formatDateTime(prescription.issuedAt) })}
      aside={
        <div className="flex flex-wrap gap-2">
          {prescription.apciRelated ? <Badge tone="info">{t('patient.prescriptions.apci')}</Badge> : null}
          <Badge tone={prescription.status === 'ACTIVE' ? 'ok' : 'neutral'}>{tEnum('enums.prescriptionStatus', prescription.status)}</Badge>
        </div>
      }
    >
      <p className="px-5 pt-4 text-sm text-ink-soft">
        {t('patient.prescriptions.by', { name: prescriber })}
        {prescription.validUntil ? ` ${t('patient.prescriptions.validUntil', { date: formatDate(prescription.validUntil) })}` : ''}
      </p>
      <div className="overflow-x-auto">
        <table className="mt-3 w-full min-w-[40rem] text-left text-sm">
          <thead className="border-y border-line bg-paper text-xs text-ink-soft">
            <tr>
              <th scope="col" className="px-5 py-2 font-medium">{t('patient.prescriptions.medicine')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('patient.prescriptions.dosage')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('patient.prescriptions.duration')}</th>
              <th scope="col" className="px-5 py-2 font-medium">{t('patient.prescriptions.reimbursement')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {prescription.lines.map((line) => (
              <tr key={line.lineNumber}>
                <th scope="row" className="px-5 py-3 text-left font-normal">
                  <span className="font-medium">{line.brandName}</span>
                  <span className="block text-xs text-ink-soft">{line.dci}</span>
                </th>
                <td className="px-3 py-3">{line.dosage}</td>
                <td className="tabular px-3 py-3">
                  {line.durationDays ? t('patient.prescriptions.days', { count: line.durationDays }) : '—'}
                  <span className="block text-xs text-ink-soft">{t('patient.prescriptions.boxes', { count: line.quantity })}</span>
                </td>
                <td className="px-5 py-3">
                  {tEnum('enums.medicineCategory', line.category)}
                  {line.priorApprovalRequired ? <span className="block text-xs text-ink-soft">{t('patient.prescriptions.priorApproval')}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
