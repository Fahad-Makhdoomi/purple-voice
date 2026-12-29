'use client';

import { useRef, useState } from 'react';
import { CheckCircle2, Clock, FileText, Trash2, Upload } from 'lucide-react';
import {
  KYC_ACCEPT,
  KYC_DOCUMENT_INFO,
  KYC_MAX_FILE_MB,
  kycEditable,
  missingKycDocuments,
  requiredKycDocuments,
  type KycDocumentKind,
  type KycDocumentView,
  type KycEntityType,
  type KycView,
} from '@pv/shared';
import { api } from '@/lib/api';
import { COUNTRIES, countryName } from '@/lib/countries';
import { fieldErrors, type FieldErrors } from '@/lib/form-errors';
import { formatDate } from '@/lib/format';
import { Field } from '@/components/forms/Field';
import { toast, useAction } from '@/components/ui';

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** The customer's identity check: details, then documents, then submit. */
export function KycForm({
  kyc,
  defaults,
  onChange,
}: {
  kyc: KycView;
  /** Prefills an empty form from the workspace's profile. */
  defaults?: { company?: string; name?: string; country?: string | null };
  onChange: () => void | Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  if (!kycEditable(kyc.status)) return <KycSummary kyc={kyc} />;
  return (
    <div className="space-y-8">
      {kyc.status === 'REJECTED' && kyc.rejectionReason && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-3" role="alert">
          <p className="font-semibold">Our team needs a change</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-ink-soft">{kyc.rejectionReason}</p>
        </div>
      )}
      <section aria-labelledby="kyc-details">
        <h3 id="kyc-details" className="mb-4 font-semibold">
          1. Your details
        </h3>
        {kyc.details && !editing ? (
          <>
            <Details kyc={kyc} />
            <button
              type="button"
              className="btn btn-secondary btn-sm mt-4"
              onClick={() => setEditing(true)}
            >
              Edit details
            </button>
          </>
        ) : (
          <DetailsForm
            kyc={kyc}
            defaults={defaults}
            onSaved={async () => {
              setEditing(false);
              await onChange();
            }}
          />
        )}
      </section>
      <section aria-labelledby="kyc-documents">
        <h3 id="kyc-documents" className="font-semibold">
          2. Your documents
        </h3>
        {kyc.details && !editing ? (
          <Documents kyc={kyc} entityType={kyc.details.entityType} onChange={onChange} />
        ) : (
          <p className="mt-1 text-sm text-muted">Save your details to add documents.</p>
        )}
      </section>
    </div>
  );
}

function DetailsForm({
  kyc,
  defaults,
  onSaved,
}: {
  kyc: KycView;
  defaults?: { company?: string; name?: string; country?: string | null };
  onSaved: () => Promise<void>;
}) {
  const d = kyc.details;
  const [entityType, setEntityType] = useState<KycEntityType>(d?.entityType ?? 'BUSINESS');
  const [errors, setErrors] = useState<FieldErrors>({});
  const { busy, run } = useAction();
  const business = entityType === 'BUSINESS';
  return (
    <form
      className="grid gap-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setErrors({});
        void run(async () => {
          try {
            await api('/app/kyc', {
              method: 'PUT',
              body: { ...Object.fromEntries(f), entityType },
            });
            await onSaved();
            toast('Details saved');
          } catch (err) {
            // Shown next to the fields; anything else becomes a toast.
            const byField = fieldErrors(err);
            if (!Object.keys(byField).length) throw err;
            setErrors(byField);
          }
        });
      }}
    >
      <fieldset className="sm:col-span-2">
        <legend className="label">Who will use the number?</legend>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['BUSINESS', 'A business'],
              ['INDIVIDUAL', 'An individual'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="chip"
              aria-pressed={entityType === value}
              onClick={() => setEntityType(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <Field
        id="legalName"
        label={business ? 'Registered business name' : 'Full name, as on your ID'}
        error={errors.legalName}
        className={business ? undefined : 'sm:col-span-2'}
      >
        <input
          key={entityType}
          id="legalName"
          name="legalName"
          className="input"
          defaultValue={d?.legalName ?? (business ? defaults?.company : defaults?.name) ?? ''}
          required
        />
      </Field>
      {business && (
        <Field
          id="registrationNumber"
          label="Registration or tax number"
          help="Company number, GSTIN, VAT number or EIN."
          error={errors.registrationNumber}
        >
          <input
            id="registrationNumber"
            name="registrationNumber"
            className="input"
            defaultValue={d?.registrationNumber ?? ''}
            required
          />
        </Field>
      )}
      <Field
        id="contactName"
        label="Contact person"
        help="Who we can ask about these documents."
        error={errors.contactName}
      >
        <input
          id="contactName"
          name="contactName"
          className="input"
          defaultValue={d?.contactName ?? defaults?.name ?? ''}
          required
        />
      </Field>
      <Field id="kyc-country" label="Country" error={errors.country}>
        <select
          id="kyc-country"
          name="country"
          className="select"
          defaultValue={d?.country ?? defaults?.country ?? ''}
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
        id="addressLine"
        label="Street address"
        className="sm:col-span-2"
        error={errors.addressLine}
      >
        <input
          id="addressLine"
          name="addressLine"
          className="input"
          defaultValue={d?.addressLine ?? ''}
          autoComplete="street-address"
          required
        />
      </Field>
      <Field id="city" label="City" error={errors.city}>
        <input
          id="city"
          name="city"
          className="input"
          defaultValue={d?.city ?? ''}
          autoComplete="address-level2"
          required
        />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="region" label="State or region" optional error={errors.region}>
          <input
            id="region"
            name="region"
            className="input"
            defaultValue={d?.region ?? ''}
            autoComplete="address-level1"
          />
        </Field>
        <Field id="postalCode" label="Postal code" optional error={errors.postalCode}>
          <input
            id="postalCode"
            name="postalCode"
            className="input"
            defaultValue={d?.postalCode ?? ''}
            autoComplete="postal-code"
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <button className="btn btn-primary" disabled={busy}>
          Save details
        </button>
      </div>
    </form>
  );
}

function Documents({
  kyc,
  entityType,
  onChange,
}: {
  kyc: KycView;
  entityType: KycEntityType;
  onChange: () => void | Promise<void>;
}) {
  const { busy, run } = useAction();
  const [agreed, setAgreed] = useState(false);
  const required = requiredKycDocuments(entityType);
  const missing = missingKycDocuments(entityType, kyc.documents);

  const upload = (kind: KycDocumentKind, file: File) =>
    run(async () => {
      if (file.size > KYC_MAX_FILE_MB * 1024 * 1024)
        throw new Error(`That file is over ${KYC_MAX_FILE_MB} MB`);
      const body = new FormData();
      // The kind first: the server reads fields in order.
      body.append('kind', kind);
      body.append('file', file);
      await api('/app/kyc/documents', { method: 'POST', body });
      await onChange();
    }, 'Document added');

  return (
    <>
      <p className="mt-1 text-sm text-muted">
        PDF, JPG, PNG or WebP, up to {KYC_MAX_FILE_MB} MB each. Files are encrypted, and only our
        verification team can open them.
      </p>
      <ul className="mt-4 space-y-3">
        {[...required, 'OTHER' as const].map((kind) => (
          <DocumentSlot
            key={kind}
            kind={kind}
            optional={kind === 'OTHER'}
            documents={kyc.documents.filter((d) => d.kind === kind)}
            busy={busy}
            onUpload={(file) => upload(kind, file)}
            onRemove={(doc) =>
              run(async () => {
                await api(`/app/kyc/documents/${doc.id}`, { method: 'DELETE' });
                await onChange();
              }, 'Document removed')
            }
          />
        ))}
      </ul>
      <div className="mt-6 border-t border-line pt-5">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="checkbox mt-0.5"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <span>
            These details are true, and Purple Voice may share them with the phone carrier to issue
            my number.
          </span>
        </label>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !agreed || missing.length > 0}
            onClick={() =>
              run(async () => {
                await api('/app/kyc/submit', { body: { declaration: true } });
                toast('Sent for review');
                await onChange();
              })
            }
          >
            Submit for review
          </button>
          {missing.length > 0 && (
            <span className="text-sm text-muted">
              Still needed:{' '}
              {missing.map((k) => KYC_DOCUMENT_INFO[k].label.toLowerCase()).join(', ')}
            </span>
          )}
        </div>
      </div>
    </>
  );
}

function DocumentSlot({
  kind,
  optional,
  documents,
  busy,
  onUpload,
  onRemove,
}: {
  kind: KycDocumentKind;
  optional: boolean;
  documents: KycDocumentView[];
  busy: boolean;
  onUpload: (file: File) => void;
  onRemove: (doc: KycDocumentView) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { label, help } = KYC_DOCUMENT_INFO[kind];
  return (
    <li className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {label}
            {optional && <span className="font-normal text-subtle">(optional)</span>}
            {documents.length > 0 && (
              <CheckCircle2 size={16} className="text-success" aria-label="Added" />
            )}
          </p>
          <p className="mt-0.5 text-sm text-muted">{help}</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <Upload size={14} aria-hidden="true" />
          {documents.length ? 'Add another' : 'Upload'}
          <span className="sr-only"> {label}</span>
        </button>
        <input
          ref={input}
          type="file"
          className="hidden"
          accept={KYC_ACCEPT}
          aria-label={label}
          data-kind={kind}
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared, so choosing the same file again still counts as a change.
            e.target.value = '';
            if (file) onUpload(file);
          }}
        />
      </div>
      {documents.length > 0 && (
        <ul className="mt-3 space-y-2">
          {documents.map((d) => (
            <li
              key={d.id}
              className="flex items-center gap-3 rounded-sm bg-brand-50/60 px-3 py-2 text-sm"
            >
              <FileText size={16} className="shrink-0 text-brand-700" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{d.fileName}</span>
              <span className="num shrink-0 text-xs text-muted">{size(d.sizeBytes)}</span>
              <button
                type="button"
                className="btn btn-ghost btn-icon h-8 w-8 text-danger"
                aria-label={`Remove ${d.fileName}`}
                disabled={busy}
                onClick={() => onRemove(d)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Label and value pairs of the submitted details; the review screen shows them too. */
export function Details({ kyc }: { kyc: KycView }) {
  const d = kyc.details;
  if (!d) return null;
  const rows: Array<[string, string | null]> = [
    ['Type', d.entityType === 'BUSINESS' ? 'Business' : 'Individual'],
    ['Legal name', d.legalName],
    ['Registration or tax number', d.registrationNumber],
    ['Contact person', d.contactName],
    ['Address', [d.addressLine, d.city, d.region, d.postalCode].filter(Boolean).join(', ')],
    ['Country', countryName(d.country)],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
      {rows
        .filter(([, v]) => v)
        .map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="mt-0.5 break-words font-medium">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

function KycSummary({ kyc }: { kyc: KycView }) {
  const approved = kyc.status === 'APPROVED';
  const Icon = approved ? CheckCircle2 : Clock;
  return (
    <div className="space-y-6">
      <div className={`flex gap-3 rounded-lg p-4 ${approved ? 'bg-success/10' : 'bg-brand-50'}`}>
        <Icon
          size={20}
          className={`mt-0.5 shrink-0 ${approved ? 'text-success' : 'text-brand-700'}`}
          aria-hidden="true"
        />
        <div>
          <p className="font-semibold">{approved ? 'You’re verified' : 'We’re reviewing this'}</p>
          <p className="mt-0.5 text-sm text-ink-soft">
            {approved
              ? `Approved on ${formatDate(kyc.reviewedAt)}. Contact support if any of this changes.`
              : `Sent on ${formatDate(kyc.submittedAt)}. We’ll email you when it’s done.`}
          </p>
        </div>
      </div>
      <Details kyc={kyc} />
      <ul className="space-y-2">
        {kyc.documents.map((d) => (
          <li key={d.id} className="flex items-center gap-3 text-sm">
            <FileText size={16} className="shrink-0 text-brand-700" aria-hidden="true" />
            <span className="font-medium">{KYC_DOCUMENT_INFO[d.kind].label}</span>
            <span className="min-w-0 truncate text-muted">{d.fileName}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
