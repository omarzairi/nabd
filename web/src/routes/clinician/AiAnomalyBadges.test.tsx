import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AiAnomalyBadges, type AiAnomalyView } from './AiAnomalyBadges';

const anomaly: AiAnomalyView = {
  id: '0190a000-0000-7000-8007-000000000003',
  severity: 'WATCH',
  score: 0.874,
  vitalTypes: ['HEART_RATE', 'SPO2'],
  explanation: 'Fréquence cardiaque inhabituellement élevée au repos.',
  decisional: false,
  detectedAt: '2026-11-17T10:18:05Z',
};

describe('AiAnomalyBadges — pré-alertes IA (R21)', () => {
  it('shows each pre-alert as a non-decisional "pré-alerte IA" badge with its context', () => {
    render(<AiAnomalyBadges anomalies={[anomaly]} />);

    const list = screen.getByRole('list', { name: 'Pré-alertes IA' });
    const item = within(list).getByRole('listitem');
    expect(within(item).getByText('pré-alerte IA')).toBeInTheDocument();
    expect(within(item).getByText('À surveiller')).toBeInTheDocument();
    expect(within(item).getByText(/^Fréquence cardiaque, /)).toBeInTheDocument();
    expect(within(item).getByText('score 0.87')).toBeInTheDocument();
    expect(within(item).getByText(anomaly.explanation as string)).toBeInTheDocument();
    expect(item).toHaveAttribute('data-decisional', 'false');
    // Never decisional: nothing to act on from a pre-alert.
    expect(within(item).queryByRole('button')).toBeNull();
    expect(screen.getByText(/jamais décisionnels/)).toBeInTheDocument();
  });

  it('says so when there is no recent pre-alert', () => {
    render(<AiAnomalyBadges anomalies={[]} />);
    expect(screen.getByText('Aucune pré-alerte IA récente.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });
});
