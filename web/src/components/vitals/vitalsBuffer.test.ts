import { describe, expect, it } from 'vitest';

import { VitalsBuffer } from './vitalsBuffer';

const hr = (at: number, value: number) => ({ type: 'HEART_RATE' as const, value, unit: '/min', at });

describe('VitalsBuffer', () => {
  it('keeps one aligned series per vital sign', () => {
    const buffer = new VitalsBuffer();
    buffer.push(hr(10, 72));
    buffer.push({ type: 'SPO2', value: 97, unit: '%', at: 10 });
    buffer.push(hr(15, 75));
    expect(buffer.series('HEART_RATE')).toEqual([
      [10, 15],
      [72, 75],
    ]);
    expect(buffer.series('SPO2')).toEqual([[10], [97]]);
    expect(buffer.series('TEMPERATURE')).toEqual([[], []]);
  });

  it('drops the oldest samples beyond its capacity', () => {
    const buffer = new VitalsBuffer(3);
    for (let second = 1; second <= 5; second += 1) buffer.push(hr(second, 60 + second));
    expect(buffer.series('HEART_RATE')).toEqual([
      [3, 4, 5],
      [63, 64, 65],
    ]);
  });

  it('ignores out-of-order samples so the time axis stays sorted', () => {
    const buffer = new VitalsBuffer();
    buffer.push(hr(20, 80));
    expect(buffer.push(hr(12, 70))).toBe(false);
    expect(buffer.series('HEART_RATE')[0]).toEqual([20]);
    expect(buffer.latest('HEART_RATE')?.value).toBe(80);
  });

  it('replaces a reading taken at the same instant', () => {
    const buffer = new VitalsBuffer();
    buffer.push(hr(20, 80));
    buffer.push(hr(20, 84));
    expect(buffer.series('HEART_RATE')).toEqual([[20], [84]]);
  });

  it('bumps its version on every accepted sample', () => {
    const buffer = new VitalsBuffer();
    const before = buffer.version;
    buffer.push(hr(1, 60));
    buffer.push(hr(0, 60));
    expect(buffer.version).toBe(before + 1);
  });

  it('exposes the latest value of each vital sign', () => {
    const buffer = new VitalsBuffer();
    buffer.push(hr(1, 60));
    buffer.push(hr(2, 61));
    expect(buffer.snapshot()).toEqual({ HEART_RATE: hr(2, 61) });
  });
});
