import { describe, expect, it } from 'vitest';
import { Kind } from 'graphql';
import { DateScalar, DateTimeScalar, MillimesScalar } from '../../src/schema/scalars.js';
import { ageOn, monitoringFrequency } from '../../src/domain/clinical.js';

describe('custom scalars of the contract', () => {
  it('serialises DateTime in UTC and rejects malformed instants', () => {
    expect(DateTimeScalar.serialize('2026-11-17T11:20:42+01:00')).toBe('2026-11-17T10:20:42Z');
    expect(DateTimeScalar.serialize('2026-11-18T08:00:00.000Z')).toBe('2026-11-18T08:00:00Z');
    expect(DateTimeScalar.parseValue('2026-11-17T10:20:42.250Z')).toBe('2026-11-17T10:20:42.250Z');
    expect(() => DateTimeScalar.parseValue('17/11/2026')).toThrow(/DateTime invalide/);
  });

  it('accepts only real calendar dates', () => {
    expect(DateScalar.parseValue('2026-02-28')).toBe('2026-02-28');
    expect(() => DateScalar.parseValue('2026-02-30')).toThrow(/Date invalide/);
    expect(DateScalar.parseLiteral({ kind: Kind.STRING, value: '2026-11-17' }, undefined)).toBe('2026-11-17');
  });

  it('serialises Millimes as a 64-bit decimal string', () => {
    expect(MillimesScalar.serialize(3_250_000n)).toBe('3250000');
    expect(MillimesScalar.serialize(9_007_199_254_740_993n)).toBe('9007199254740993');
    expect(MillimesScalar.parseValue('9223372036854775807')).toBe(9_223_372_036_854_775_807n);
    expect(() => MillimesScalar.parseValue('9223372036854775808')).toThrow(/64 bits/);
    expect(() => MillimesScalar.parseValue('12.5')).toThrow(/Millimes invalide/);
  });
});

describe('clinical helpers', () => {
  it('computes the age in completed years', () => {
    expect(ageOn('1959-03-14', new Date('2026-11-17T00:00:00Z'))).toBe(67);
    expect(ageOn('1981-11-18', new Date('2026-11-17T23:00:00Z'))).toBe(44);
    expect(ageOn('1981-11-17', new Date('2026-11-17T00:00:00Z'))).toBe(45);
  });

  it('maps each NEWS2 band to the RCP monitoring frequency', () => {
    expect(monitoringFrequency('LOW', 0)).toBe('toutes les 12 heures');
    expect(monitoringFrequency('LOW', 3)).toBe('toutes les 4 à 6 heures');
    expect(monitoringFrequency('LOW_MEDIUM', 3)).toBe('toutes les heures');
    expect(monitoringFrequency('MEDIUM', 5)).toBe('toutes les heures');
    expect(monitoringFrequency('HIGH', 9)).toBe('continue');
  });
});
