'use client';

import { useMemo, useState } from 'react';
import { INDUSTRIES, USE_CASES, USE_CASE_LABELS, type WorkspaceProfileView } from '@pv/shared';
import { api } from '@/lib/api';
import { COUNTRIES, timeZones } from '@/lib/countries';
import { fieldErrors, type FieldErrors } from '@/lib/form-errors';
import { Field } from '@/components/forms/Field';
import { useAction } from '@/components/ui';

export interface OnboardingState {
  profile: WorkspaceProfileView;
  profileComplete: boolean;
  onboardedAt: string | null;
}

/** Who the customer is: the wizard's first step, and Settings afterwards. */
export function ProfileForm({
  state,
  submitLabel,
  onSaved,
  children,
}: {
  state: OnboardingState;
  submitLabel: string;
  onSaved: (next: OnboardingState) => void | Promise<void>;
  /** Extra fields shown after the profile's own (Settings adds the email). */
  children?: React.ReactNode;
}) {
  const { profile, profileComplete } = state;
  const [errors, setErrors] = useState<FieldErrors>({});
  const { busy, run } = useAction();
  // A new workspace is on UTC only because nobody chose: suggest the browser's zone.
  const zone = profileComplete
    ? profile.timezone
    : Intl.DateTimeFormat().resolvedOptions().timeZone || profile.timezone;
  const zones = useMemo(() => timeZones(zone), [zone]);

  return (
    <form
      className="grid gap-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const text = (k: string) => String(f.get(k) ?? '').trim();
        setErrors({});
        void run(async () => {
          try {
            const next = await api<OnboardingState>('/app/onboarding/profile', {
              method: 'PUT',
              body: {
                name: text('name'),
                company: text('company'),
                // People type spaces, dashes and brackets; the API wants digits.
                phone: text('phone').replace(/[\s().-]/g, ''),
                country: text('country'),
                timezone: text('timezone'),
                industry: text('industry'),
                useCase: text('useCase'),
                website: text('website'),
              },
            });
            await onSaved(next);
          } catch (err) {
            // Shown next to the fields; anything else becomes a toast.
            const byField = fieldErrors(err);
            if (!Object.keys(byField).length) throw err;
            setErrors(byField);
          }
        });
      }}
    >
      <Field id="name" label="Your name" error={errors.name}>
        <input
          id="name"
          name="name"
          className="input"
          defaultValue={profile.name}
          autoComplete="name"
          required
          minLength={2}
        />
      </Field>
      <Field id="company" label="Company name" error={errors.company}>
        <input
          id="company"
          name="company"
          className="input"
          defaultValue={profile.company}
          autoComplete="organization"
          required
          minLength={2}
        />
      </Field>
      <Field
        id="phone"
        label="Contact phone"
        help="With country code. We only use it to reach you about your account."
        error={errors.phone}
      >
        <input
          id="phone"
          name="phone"
          type="tel"
          className="input"
          placeholder="+14155550123"
          defaultValue={profile.phone ?? ''}
          autoComplete="tel"
          required
        />
      </Field>
      <Field id="website" label="Website" optional error={errors.website}>
        <input
          id="website"
          name="website"
          className="input"
          placeholder="example.com"
          defaultValue={profile.website ?? ''}
          autoComplete="url"
        />
      </Field>
      <Field id="country" label="Country" error={errors.country}>
        <select
          id="country"
          name="country"
          className="select"
          defaultValue={profile.country ?? ''}
          autoComplete="country"
          required
        >
          <option value="" disabled>
            Choose a country
          </option>
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field id="timezone" label="Time zone" error={errors.timezone}>
        <select id="timezone" name="timezone" className="select" defaultValue={zone} required>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </Field>
      <Field id="industry" label="Industry" error={errors.industry}>
        <select
          id="industry"
          name="industry"
          className="select"
          defaultValue={profile.industry ?? ''}
          required
        >
          <option value="" disabled>
            Choose an industry
          </option>
          {INDUSTRIES.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
      </Field>
      <Field id="useCase" label="What will your agents mostly do?" error={errors.useCase}>
        <select
          id="useCase"
          name="useCase"
          className="select"
          defaultValue={profile.useCase ?? ''}
          required
        >
          <option value="" disabled>
            Choose one
          </option>
          {USE_CASES.map((u) => (
            <option key={u} value={u}>
              {USE_CASE_LABELS[u]}
            </option>
          ))}
        </select>
      </Field>
      {children}
      <div className="sm:col-span-2">
        <button className="btn btn-primary" disabled={busy}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
