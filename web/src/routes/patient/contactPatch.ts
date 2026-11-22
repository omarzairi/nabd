import type { Patient, PatientPatch } from '@/api/rest/portal';

/** Editable contact details of a patient, as strings bound to form controls. */
export interface ContactForm {
  phone: string;
  email: string;
  addressLine: string;
  city: string;
  postalCode: string;
  governorate: string;
  emergencyName: string;
  emergencyRelationship: string;
  emergencyPhone: string;
  preferredLanguage: 'fr' | 'ar' | 'en';
}

export function contactFormOf(patient: Patient): ContactForm {
  return {
    phone: patient.phone ?? '',
    email: patient.email ?? '',
    addressLine: patient.address?.line ?? '',
    city: patient.address?.city ?? '',
    postalCode: patient.address?.postalCode ?? '',
    governorate: patient.address?.governorate ?? '',
    emergencyName: patient.emergencyContact?.name ?? '',
    emergencyRelationship: patient.emergencyContact?.relationship ?? '',
    emergencyPhone: patient.emergencyContact?.phone ?? '',
    preferredLanguage: patient.preferredLanguage ?? 'fr',
  };
}

const optional = (value: string): string | undefined => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/**
 * Builds the JSON Merge Patch (RFC 7396) between the stored patient and the form: only members that changed
 * are sent, a cleared member is sent as `null` (deletion), nested objects are replaced as a whole.
 * Returns `null` when nothing changed, so no request is made.
 */
export function contactPatch(original: Patient, form: ContactForm): PatientPatch | null {
  const before = contactFormOf(original);
  const patch: PatientPatch = {};

  if (form.phone.trim() !== before.phone) patch.phone = optional(form.phone) ?? null;
  if (form.email.trim() !== before.email) patch.email = optional(form.email) ?? null;

  const addressChanged =
    form.addressLine.trim() !== before.addressLine ||
    form.city.trim() !== before.city ||
    form.postalCode.trim() !== before.postalCode ||
    form.governorate.trim() !== before.governorate;
  if (addressChanged) {
    const line = optional(form.addressLine);
    const city = optional(form.city);
    patch.address =
      line && city ? { line, city, postalCode: optional(form.postalCode), governorate: optional(form.governorate) } : null;
  }

  const emergencyChanged =
    form.emergencyName.trim() !== before.emergencyName ||
    form.emergencyRelationship.trim() !== before.emergencyRelationship ||
    form.emergencyPhone.trim() !== before.emergencyPhone;
  if (emergencyChanged) {
    const name = optional(form.emergencyName);
    const phone = optional(form.emergencyPhone);
    patch.emergencyContact = name && phone ? { name, phone, relationship: optional(form.emergencyRelationship) } : null;
  }

  if (form.preferredLanguage !== before.preferredLanguage) patch.preferredLanguage = form.preferredLanguage;

  return Object.keys(patch).length > 0 ? patch : null;
}

const PHONE = /^\+[1-9][0-9]{7,14}$/;
const POSTAL_CODE = /^[0-9]{4}$/;

export type ContactErrors = Partial<Record<keyof ContactForm, 'phone' | 'postalCode' | 'addressPair' | 'emergencyPair' | 'email'>>;

/** Client-side mirror of the contract facets, so most mistakes are caught before the round trip. */
export function validateContact(form: ContactForm): ContactErrors {
  const errors: ContactErrors = {};
  if (form.phone.trim() && !PHONE.test(form.phone.trim())) errors.phone = 'phone';
  if (form.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) errors.email = 'email';
  if (form.postalCode.trim() && !POSTAL_CODE.test(form.postalCode.trim())) errors.postalCode = 'postalCode';
  if (Boolean(form.addressLine.trim()) !== Boolean(form.city.trim())) {
    errors[form.addressLine.trim() ? 'city' : 'addressLine'] = 'addressPair';
  }
  if (form.emergencyPhone.trim() && !PHONE.test(form.emergencyPhone.trim())) errors.emergencyPhone = 'phone';
  if (Boolean(form.emergencyName.trim()) !== Boolean(form.emergencyPhone.trim())) {
    errors[form.emergencyName.trim() ? 'emergencyPhone' : 'emergencyName'] ??= 'emergencyPair';
  }
  return errors;
}
