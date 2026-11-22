import { describe, expect, it } from 'vitest';

import { contactFormOf, contactPatch, validateContact } from './contactPatch';
import type { Patient } from '@/api/rest/portal';

const patient: Patient = {
  id: '0190a000-0000-7000-8000-000000000001',
  cnamIdentifier: '1987654301',
  givenName: 'Ahmed',
  familyName: 'Ben Salah',
  birthDate: '1959-03-14',
  sex: 'MALE',
  service: 'CARDIOLOGY',
  phone: '+21620000001',
  email: 'ahmed.bensalah@nabd.example',
  address: { line: '12 rue de la Liberté', city: 'Tunis', postalCode: '1002', governorate: 'Tunis' },
  emergencyContact: { name: 'Sonia Ben Salah', relationship: 'Épouse', phone: '+21620000101' },
  preferredLanguage: 'fr',
  createdAt: '2026-01-05T08:00:00Z',
  updatedAt: '2026-11-17T08:00:00Z',
};

describe('contactPatch', () => {
  it('returns null when nothing changed', () => {
    expect(contactPatch(patient, contactFormOf(patient))).toBeNull();
  });

  it('sends only the members that changed', () => {
    const form = { ...contactFormOf(patient), phone: '+21620000099' };
    expect(contactPatch(patient, form)).toEqual({ phone: '+21620000099' });
  });

  it('sends null to delete a cleared optional member (RFC 7396)', () => {
    const form = { ...contactFormOf(patient), email: '  ' };
    expect(contactPatch(patient, form)).toEqual({ email: null });
  });

  it('replaces the address as a whole and drops empty optional parts', () => {
    const form = { ...contactFormOf(patient), city: 'La Marsa', postalCode: '' };
    expect(contactPatch(patient, form)).toEqual({
      address: { line: '12 rue de la Liberté', city: 'La Marsa', postalCode: undefined, governorate: 'Tunis' },
    });
  });

  it('deletes the emergency contact when its required members are cleared', () => {
    const form = { ...contactFormOf(patient), emergencyName: '', emergencyPhone: '', emergencyRelationship: '' };
    expect(contactPatch(patient, form)).toEqual({ emergencyContact: null });
  });
});

describe('validateContact', () => {
  it('accepts the stored values', () => {
    expect(validateContact(contactFormOf(patient))).toEqual({});
  });

  it('rejects a phone number that is not in international format', () => {
    expect(validateContact({ ...contactFormOf(patient), phone: '20 000 001' })).toEqual({ phone: 'phone' });
  });

  it('requires street and city together', () => {
    expect(validateContact({ ...contactFormOf(patient), city: '' })).toEqual({ city: 'addressPair' });
  });

  it('requires a phone number for the emergency contact', () => {
    expect(validateContact({ ...contactFormOf(patient), emergencyPhone: '' })).toEqual({ emergencyPhone: 'emergencyPair' });
  });
});
