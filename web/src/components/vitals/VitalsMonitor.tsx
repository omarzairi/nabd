import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

import type { StreamStatus, VitalsStream } from './useVitalsStream';
import type { VitalsBuffer } from './vitalsBuffer';
import type { VitalKey } from '@/api/grpc/telemetry';
import { ErrorNotice } from '@/components/ErrorNotice';
import { t, tEnum, type MessageKey } from '@/i18n';
import { cn } from '@/lib/cn';

/** Width of the sliding time window, in seconds. */
const WINDOW_SECONDS = 180;
const REPAINT_MS = 500;

interface Channel {
  type: VitalKey;
  /** CSS custom property holding the trace colour (same conventions as bedside monitors). */
  colorVar: string;
  unit: string;
  /** Minimum span of the y axis, so a flat signal does not fill the whole height with noise. */
  minSpan: number;
  digits: number;
}

const CHANNELS: readonly Channel[] = [
  { type: 'HEART_RATE', colorVar: '--color-trace-hr', unit: '/min', minSpan: 30, digits: 0 },
  { type: 'SPO2', colorVar: '--color-trace-spo2', unit: '%', minSpan: 8, digits: 0 },
  { type: 'RESPIRATORY_RATE', colorVar: '--color-trace-rr', unit: '/min', minSpan: 10, digits: 0 },
  { type: 'SYSTOLIC_BP', colorVar: '--color-trace-bp', unit: 'mmHg', minSpan: 40, digits: 0 },
];

const STATUS_TEXT: Record<StreamStatus, MessageKey> = {
  connecting: 'clinician.monitor.connecting',
  live: 'clinician.monitor.live',
  reconnecting: 'clinician.monitor.reconnecting',
  failed: 'clinician.monitor.failed',
};

const cssColor = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#ffffff';

const format = (value: number | undefined, digits: number): string =>
  value === undefined ? '--' : value.toFixed(digits).replace('.', ',');

/**
 * Live vitals monitor — the one dark surface of the interface, modelled on a bedside monitor: one trace per
 * vital sign, its current value in large tabular digits. Data comes from the gRPC-Web server stream; the
 * canvases repaint on a fixed clock, independently of React.
 */
export function VitalsMonitor({ stream }: { stream: VitalsStream }) {
  const { buffer, latest, status, error, restart } = stream;
  const diastolic = latest.DIASTOLIC_BP?.value;
  const temperature = latest.TEMPERATURE?.value;

  return (
    <section className="monitor bg-monitor text-monitor-text" aria-label={t('clinician.monitor.title')}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-monitor-grid px-4 py-2.5">
        <h2 className="font-sans text-sm font-medium tracking-normal text-white">{t('clinician.monitor.title')}</h2>
        <p role="status" className="flex items-center gap-2 text-xs">
          <span
            aria-hidden
            className={cn('size-2 rounded-full', status === 'live' ? 'bg-trace-hr' : status === 'failed' ? 'bg-news-3' : 'bg-news-1')}
          />
          {t(STATUS_TEXT[status])}
        </p>
      </header>

      <div className="divide-y divide-monitor-grid">
        {CHANNELS.map((channel) => {
          const value = latest[channel.type]?.value;
          return (
            <div key={channel.type} className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-stretch sm:grid-cols-[minmax(0,1fr)_10rem]">
              <Trace buffer={buffer} channel={channel} />
              <div className="flex flex-col justify-center border-l border-monitor-grid px-3 py-2" style={{ color: `var(${channel.colorVar})` }}>
                <p className="text-xs">{tEnum('enums.vitalShort', channel.type)}</p>
                <p className="tabular font-mono text-[2rem] leading-none font-semibold sm:text-[2.5rem]">
                  <span className="sr-only">{tEnum('enums.vital', channel.type)} : </span>
                  {format(value, channel.digits)}
                  {channel.type === 'SYSTOLIC_BP' ? <span className="text-xl sm:text-2xl">/{format(diastolic, 0)}</span> : null}
                </p>
                <p className="text-xs opacity-75">{channel.unit}</p>
              </div>
            </div>
          );
        })}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-monitor-grid px-4 py-2 text-xs">
        <p>{t('clinician.monitor.window', { minutes: WINDOW_SECONDS / 60 })}</p>
        <p className="tabular font-mono" style={{ color: 'var(--color-trace-temp)' }}>
          {tEnum('enums.vitalShort', 'TEMPERATURE')} {format(temperature, 1)} °C
        </p>
      </footer>

      {error && status !== 'live' ? (
        <ErrorNotice error={error} onRetry={status === 'failed' ? restart : undefined} className="border-l-news-3" />
      ) : null}
    </section>
  );
}

function Trace({ buffer, channel }: { buffer: VitalsBuffer; channel: Channel }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const stroke = cssColor(channel.colorVar);
    const grid = cssColor('--color-monitor-grid');
    const text = cssColor('--color-monitor-text');

    const plot = new uPlot(
      {
        width: Math.max(element.clientWidth, 120),
        height: 84,
        padding: [8, 0, 6, 0],
        cursor: { show: false },
        legend: { show: false },
        select: { show: false, left: 0, top: 0, width: 0, height: 0 },
        scales: {
          x: {
            time: true,
            range: () => {
              const now = Date.now() / 1000;
              return [now - WINDOW_SECONDS, now];
            },
          },
          y: {
            range: (_plot, min, max) => {
              if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, channel.minSpan];
              const span = Math.max(max - min, channel.minSpan);
              const middle = (min + max) / 2;
              return [Math.floor(middle - span / 2), Math.ceil(middle + span / 2)];
            },
          },
        },
        axes: [
          { show: false },
          {
            size: 38,
            stroke: text,
            font: '11px "Atkinson Hyperlegible Mono Variable", monospace',
            grid: { stroke: grid, width: 1 },
            ticks: { show: false },
            splits: (_plot, _axis, min, max) => [min, (min + max) / 2, max],
          },
        ],
        series: [{}, { stroke, width: 2, points: { show: true, size: 5, fill: stroke } }],
      },
      buffer.series(channel.type),
      element,
    );

    // Setting the data re-evaluates the scales, which also slides the time window — a few hundred points
    // per channel, twice a second: far below one frame of work.
    const timer = window.setInterval(() => plot.setData(buffer.series(channel.type)), REPAINT_MS);

    const observer = new ResizeObserver(() => plot.setSize({ width: Math.max(element.clientWidth, 120), height: 84 }));
    observer.observe(element);

    return () => {
      window.clearInterval(timer);
      observer.disconnect();
      plot.destroy();
    };
  }, [buffer, channel]);

  // The numeric readout next to the trace is the accessible representation of this signal.
  return <div ref={host} aria-hidden className="min-w-0 overflow-hidden" />;
}
