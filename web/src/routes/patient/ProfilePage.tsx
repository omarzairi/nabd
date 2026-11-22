import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { toast } from 'sonner';

import { contactFormOf, contactPatch, validateContact, type ContactErrors, type ContactForm } from './contactPatch';
import { ApiError } from '@/api/problem';
import { portal, type Patient, type Versioned } from '@/api/rest/portal';
import { usePatientId } from '@/auth/AuthContext';
import { ErrorNotice } from '@/components/ErrorNotice';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form';
import { Facts, PageHeader, Panel, Spinner } from '@/components/ui/layout';
import { formatDate, formatDateTime, t, tEnum, type MessageKey } from '@/i18n';

const ERROR_TEXT: Record<NonNullable<ContactErrors[keyof ContactErrors]>, MessageKey> = {
  phone: 'patient.profile.invalidPhone',
  email: 'patient.profile.invalidEmail',
  postalCode: 'patient.profile.invalidPostalCode',
  addressPair: 'patient.profile.addressPair',
  emergencyPair: 'patient.profile.emergencyPair',
  cannotClear: 'patient.profile.cannotClear',
};

export function ProfilePage() {
  const patientId = usePatientId();
  const query = useQuery({ queryKey: ['portal', 'patient', patientId], queryFn: () => portal.getPatient(patientId) });

  return (
    <>
      <PageHeader title={t('patient.profile.title')} lead={t('patient.profile.lead')} />
      {query.isPending ? <Spinner /> : null}
      {query.isError ? <ErrorNotice error={query.error} onRetry={() => void query.refetch()} /> : null}
      {query.data ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <IdentityPanel patient={query.data.value} />
          {/* Remounting on a new ETag resets the form to the latest stored version. */}
          <ContactPanel key={query.data.etag} patientId={patientId} current={query.data} />
        </div>
      ) : null}
    </>
  );
}

function IdentityPanel({ patient }: { patient: Patient }) {
  return (
    <Panel title={t('patient.profile.identity')}>
      <p className="font-display text-xl font-semibold">
        {patient.givenName} {patient.familyName}
      </p>
      <Facts
        className="mt-5"
        items={[
          [t('patient.profile.birthDate'), formatDate(patient.birthDate)],
          [t('patient.profile.sex'), tEnum('enums.sex', patient.sex)],
          [t('patient.profile.cnamIdentifier'), <span className="tabular font-mono">{patient.cnamIdentifier}</span>],
          [t('patient.profile.service'), tEnum('enums.service', patient.service)],
        ]}
      />
      <p className="mt-5 text-xs text-ink-soft">{t('patient.profile.identityNote')}</p>
    </Panel>
  );
}

function ContactPanel({ patientId, current }: { patientId: string; current: Versioned<Patient> }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ContactForm>(() => contactFormOf(current.value));
  const [errors, setErrors] = useState<ContactErrors>({});

  const mutation = useMutation({
    mutationFn: (patch: NonNullable<ReturnType<typeof contactPatch>>) => portal.updatePatient(patientId, patch, current.etag),
    onSuccess: (updated) => {
      queryClient.setQueryData(['portal', 'patient', patientId], updated);
      toast.success(t('patient.profile.saved'));
    },
  });

  const set = (key: keyof ContactForm) => (event: { target: { value: string } }) =>
    setForm((previous) => ({ ...previous, [key]: event.target.value }));

  const patch = contactPatch(current.value, form);
  const stale = mutation.error instanceof ApiError && mutation.error.status === 412;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = validateContact(form, current.value);
    setErrors(found);
    if (Object.keys(found).length === 0 && patch) mutation.mutate(patch);
  };

  const errorOf = (key: keyof ContactForm): string | undefined => {
    const kind = errors[key];
    return kind ? t(ERROR_TEXT[kind]) : undefined;
  };

  return (
    <Panel title={t('patient.profile.contact')} aside={<span className="text-xs text-ink-soft">{t('app.updatedAt', { date: formatDateTime(current.value.updatedAt) })}</span>}>
      <form onSubmit={submit} noValidate className="grid gap-5 sm:grid-cols-2">
        <Field label={t('patient.profile.phone')} hint={t('patient.profile.phoneHint')} error={errorOf('phone')}>
          {(ids) => <Input type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} {...ids} />}
        </Field>
        <Field label={t('patient.profile.email')} error={errorOf('email')}>
          {(ids) => <Input type="email" autoComplete="email" value={form.email} onChange={set('email')} {...ids} />}
        </Field>
        <Field label={t('patient.profile.addressLine')} error={errorOf('addressLine')} className="sm:col-span-2">
          {(ids) => <Input autoComplete="street-address" value={form.addressLine} onChange={set('addressLine')} {...ids} />}
        </Field>
        <Field label={t('patient.profile.city')} error={errorOf('city')}>
          {(ids) => <Input autoComplete="address-level2" value={form.city} onChange={set('city')} {...ids} />}
        </Field>
        <Field label={t('patient.profile.postalCode')} error={errorOf('postalCode')}>
          {(ids) => <Input inputMode="numeric" autoComplete="postal-code" value={form.postalCode} onChange={set('postalCode')} {...ids} />}
        </Field>
        <Field label={t('patient.profile.governorate')} error={errorOf('governorate')}>
          {(ids) => <Input autoComplete="address-level1" value={form.governorate} onChange={set('governorate')} {...ids} />}
        </Field>
        <Field label={t('patient.profile.language')}>
          {(ids) => (
            <Select value={form.preferredLanguage} onChange={set('preferredLanguage')} {...ids}>
              {(['fr', 'ar', 'en'] as const).map((language) => (
                <option key={language} value={language}>
                  {tEnum('enums.language', language)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <fieldset className="grid gap-5 border-t border-line pt-5 sm:col-span-2 sm:grid-cols-3">
          <legend className="float-left mb-1 w-full text-sm font-semibold sm:col-span-3">{t('patient.profile.emergencyContact')}</legend>
          <Field label={t('patient.profile.emergencyName')} error={errorOf('emergencyName')}>
            {(ids) => <Input value={form.emergencyName} onChange={set('emergencyName')} {...ids} />}
          </Field>
          <Field label={t('patient.profile.emergencyRelationship')} error={errorOf('emergencyRelationship')}>
            {(ids) => <Input value={form.emergencyRelationship} onChange={set('emergencyRelationship')} {...ids} />}
          </Field>
          <Field label={t('patient.profile.emergencyPhone')} error={errorOf('emergencyPhone')}>
            {(ids) => <Input type="tel" value={form.emergencyPhone} onChange={set('emergencyPhone')} {...ids} />}
          </Field>
        </fieldset>

        {mutation.isError ? (
          <div className="sm:col-span-2">
            <ErrorNotice
              error={mutation.error}
              onRetry={stale ? () => void queryClient.invalidateQueries({ queryKey: ['portal', 'patient', patientId] }) : undefined}
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={!patch || mutation.isPending}>
            {mutation.isPending ? t('patient.profile.saving') : t('patient.profile.save')}
          </Button>
          <Button variant="ghost" disabled={!patch || mutation.isPending} onClick={() => { setForm(contactFormOf(current.value)); setErrors({}); }}>
            {t('patient.profile.reset')}
          </Button>
          {!patch ? <p className="text-xs text-ink-soft">{t('patient.profile.noChange')}</p> : null}
        </div>
      </form>
    </Panel>
  );
}
