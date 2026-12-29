'use client';

import { useState } from 'react';
import { NUMBER_TYPES, NUMBER_TYPE_LABELS, type NumberRequestView } from '@pv/shared';
import { api } from '@/lib/api';
import { COUNTRIES } from '@/lib/countries';
import { fieldErrors, type FieldErrors } from '@/lib/form-errors';
import { formatMoney } from '@/lib/format';
import { Field } from '@/components/forms/Field';
import { toast, useAction } from '@/components/ui';

/** "Request a phone number". Sending it opens a support ticket with our team. */
export function NumberRequestForm({
  feeCents,
  defaultCountry,
  onRequested,
}: {
  feeCents: number;
  defaultCountry?: string | null;
  onRequested: (request: NumberRequestView) => void | Promise<void>;
}) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const { busy, run } = useAction();
  return (
    <form
      className="grid gap-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setErrors({});
        void run(async () => {
          try {
            const { request } = await api<{ request: NumberRequestView }>('/app/number-requests', {
              body: Object.fromEntries(f),
            });
            await onRequested(request);
            toast('Request sent to our team');
          } catch (err) {
            // Shown next to the fields; anything else becomes a toast.
            const byField = fieldErrors(err);
            if (!Object.keys(byField).length) throw err;
            setErrors(byField);
          }
        });
      }}
    >
      <Field id="nr-country" label="Country of the number" error={errors.country}>
        <select
          id="nr-country"
          name="country"
          className="select"
          defaultValue={defaultCountry ?? ''}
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
      <Field
        id="nr-type"
        label="Type"
        help="Not every type is available in every country. We'll tell you if yours isn't."
        error={errors.numberType}
      >
        <select id="nr-type" name="numberType" className="select" defaultValue="LOCAL">
          {NUMBER_TYPES.map((t) => (
            <option key={t} value={t}>
              {NUMBER_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </Field>
      <Field
        id="nr-area"
        label="City or area code"
        optional
        className="sm:col-span-2"
        error={errors.areaPreference}
      >
        <input
          id="nr-area"
          name="areaPreference"
          className="input"
          maxLength={120}
          placeholder="e.g. San Francisco or 415"
        />
      </Field>
      <Field
        id="nr-purpose"
        label="What will you use the number for?"
        help="The carrier asks us this for every number."
        className="sm:col-span-2"
        error={errors.purpose}
      >
        <textarea
          id="nr-purpose"
          name="purpose"
          className="textarea"
          required
          minLength={10}
          maxLength={1000}
          placeholder="e.g. Answering calls from our clinic's patients and booking appointments"
        />
      </Field>
      <div className="sm:col-span-2">
        <p className="mb-4 rounded-lg bg-brand-50 px-4 py-3 text-sm text-ink-soft">
          Issuing a number costs a one-time fee of <b className="num">{formatMoney(feeCents)}</b>.
          You pay after you&apos;ve sent your verification documents, not now.
        </p>
        <button className="btn btn-primary" disabled={busy}>
          Request a phone number
        </button>
      </div>
    </form>
  );
}
