import { describe, expect, it } from 'vitest';

import { canAccess, claimsFromAccessToken, homeSpace, spacePath } from './roles';
import { fakeAccessToken } from '@/test/tokens';

describe('claimsFromAccessToken', () => {
  it('reads the realm roles, the patient id and the display name from the access token', () => {
    const claims = claimsFromAccessToken(
      fakeAccessToken({
        realm_access: { roles: ['default-roles-nabd', 'patient'] },
        patient_id: '0190a000-0000-7000-8000-000000000001',
        preferred_username: 'ahmed.bensalah',
        name: 'Ahmed Ben Salah',
      }),
    );
    expect(claims.roles).toEqual(['patient']);
    expect(claims.patientId).toBe('0190a000-0000-7000-8000-000000000001');
    expect(claims.username).toBe('ahmed.bensalah');
    expect(claims.displayName).toBe('Ahmed Ben Salah');
  });

  it('ignores roles the client does not know (service, default roles)', () => {
    const claims = claimsFromAccessToken(fakeAccessToken({ realm_access: { roles: ['service', 'offline_access'] } }));
    expect(claims.roles).toEqual([]);
  });

  it('returns no role for a malformed token instead of throwing', () => {
    expect(claimsFromAccessToken('not-a-jwt').roles).toEqual([]);
    expect(claimsFromAccessToken('a.%%%.c').roles).toEqual([]);
  });

  it('decodes base64url payloads holding non-ASCII names', () => {
    const claims = claimsFromAccessToken(fakeAccessToken({ name: 'Inès Chaâbane', realm_access: { roles: ['medecin'] } }));
    expect(claims.displayName).toBe('Inès Chaâbane');
  });
});

describe('space access', () => {
  it('opens the clinician space to physicians and nurses only', () => {
    expect(canAccess(['medecin'], 'soignant')).toBe(true);
    expect(canAccess(['infirmier'], 'soignant')).toBe(true);
    expect(canAccess(['patient'], 'soignant')).toBe(false);
    expect(canAccess(['admin'], 'soignant')).toBe(false);
  });

  it('opens the patient and administration spaces to their own role only', () => {
    expect(canAccess(['patient'], 'patient')).toBe(true);
    expect(canAccess(['medecin'], 'patient')).toBe(false);
    expect(canAccess(['admin'], 'admin')).toBe(true);
    expect(canAccess(['infirmier'], 'admin')).toBe(false);
    expect(canAccess([], 'admin')).toBe(false);
  });

  it('sends each person to the home of the first space they may open', () => {
    expect(homeSpace(['patient'])).toBe('patient');
    expect(homeSpace(['infirmier'])).toBe('soignant');
    expect(homeSpace(['admin'])).toBe('admin');
    expect(homeSpace(['admin', 'medecin'])).toBe('soignant');
    expect(homeSpace([])).toBeNull();
  });

  it('maps spaces to their French URL prefix', () => {
    expect(spacePath('patient')).toBe('/patient');
    expect(spacePath('soignant')).toBe('/soignant');
    expect(spacePath('admin')).toBe('/admin');
  });
});
