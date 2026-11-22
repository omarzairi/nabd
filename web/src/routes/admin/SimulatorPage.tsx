import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { SCENARIOS, simulator, type Device, type Scenario } from '@/api/rest/simulator';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Badge, EmptyState, PageHeader, Panel, Spinner } from '@/components/ui/layout';
import { formatTime, t, tEnum } from '@/i18n';
import { DEMO_SCENARIOS, demoPatientName } from '@/lib/demoData';

/**
 * Control panel of the device simulator: start a scripted clinical scenario for a patient and watch the
 * virtual sensors. Triggering a scenario is what sets the whole chain in motion (gRPC stream → alert →
 * Temporal workflow → intervention sheet).
 */
export function SimulatorPage() {
  const queryClient = useQueryClient();
  const devices = useQuery({ queryKey: ['simulator', 'devices'], queryFn: () => simulator.listDevices(), refetchInterval: 5_000 });

  const start = useMutation({
    mutationFn: ({ patientId, scenario }: { patientId: string; scenario: Scenario }) => simulator.startScenario(patientId, scenario),
    onSuccess: async (state) => {
      toast.success(
        t('admin.simulator.started', { scenario: tEnum('admin.simulator.scenarios', state.scenario), patient: demoPatientName(state.patientId) }),
      );
      await queryClient.invalidateQueries({ queryKey: ['simulator', 'devices'] });
    },
  });

  return (
    <>
      <PageHeader title={t('admin.simulator.title')} lead={t('admin.simulator.lead')} />
      {start.isError ? <ErrorNotice className="mb-6" error={start.error} /> : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Panel title={t('admin.simulator.presets')} flush>
          <ol className="divide-y divide-line">
            {DEMO_SCENARIOS.map((preset) => (
              <li key={preset.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t(`admin.simulator.presetLabel.${preset.id}`)}</p>
                  <p className="text-sm text-ink-soft">
                    {demoPatientName(preset.patientId)}. {t(`admin.simulator.presetExpected.${preset.id}`)}
                  </p>
                </div>
                <Button
                  variant={preset.scenario === 'NORMAL' ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={start.isPending}
                  onClick={() => start.mutate({ patientId: preset.patientId, scenario: preset.scenario })}
                >
                  <Play aria-hidden />
                  {t('admin.simulator.trigger')}
                </Button>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title={t('admin.simulator.devices')} flush>
          {devices.isPending ? <Spinner className="p-5" /> : null}
          {devices.isError ? <ErrorNotice className="m-5" error={devices.error} onRetry={() => void devices.refetch()} /> : null}
          {devices.data?.length === 0 ? (
            <div className="p-5">
              <EmptyState title={t('admin.simulator.noDevice')} />
            </div>
          ) : null}
          {devices.data && devices.data.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[38rem] text-left text-sm">
                <thead className="border-b border-line bg-paper text-xs text-ink-soft">
                  <tr>
                    <th scope="col" className="px-5 py-2 font-medium">{t('admin.simulator.colDevice')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('admin.simulator.colState')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('admin.simulator.colLastSample')}</th>
                    <th scope="col" className="px-5 py-2 font-medium">{t('admin.simulator.colScenario')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {devices.data.map((device) => (
                    <DeviceRow
                      key={device.deviceId}
                      device={device}
                      disabled={start.isPending}
                      onStart={(scenario) => start.mutate({ patientId: device.patientId, scenario })}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Panel>
      </div>
    </>
  );
}

function DeviceRow({ device, disabled, onStart }: { device: Device; disabled: boolean; onStart: (scenario: Scenario) => void }) {
  const [scenario, setScenario] = useState<Scenario>(device.activeScenario);
  const label = t('admin.simulator.scenarioFor', { patient: demoPatientName(device.patientId) });
  return (
    <tr>
      <th scope="row" className="px-5 py-3 text-left font-normal">
        <span className="font-medium">{demoPatientName(device.patientId)}</span>
        <span className="block font-mono text-xs text-ink-soft">
          {device.deviceId} — {device.model}
        </span>
      </th>
      <td className="px-3 py-3">
        <Badge tone={device.connected ? 'ok' : 'warn'}>{t(device.connected ? 'admin.simulator.connected' : 'admin.simulator.disconnected')}</Badge>
        <span className="mt-1 block text-xs text-ink-soft">{tEnum('admin.simulator.scenarios', device.activeScenario)}</span>
      </td>
      <td className="tabular px-3 py-3 font-mono text-xs">{formatTime(device.lastSampleAt)}</td>
      <td className="px-5 py-3">
        <div className="flex items-center gap-2">
          <Select aria-label={label} value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)} className="h-8 w-44 text-xs">
            {SCENARIOS.map((value) => (
              <option key={value} value={value}>
                {tEnum('admin.simulator.scenarios', value)}
              </option>
            ))}
          </Select>
          <Button variant="secondary" size="sm" disabled={disabled} onClick={() => onStart(scenario)}>
            {t('admin.simulator.trigger')}
          </Button>
        </div>
      </td>
    </tr>
  );
}
