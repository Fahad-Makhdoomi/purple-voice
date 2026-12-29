'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { KycEntityType, KycStatus } from '@pv/shared';
import { useApi } from '@/lib/use-api';
import { countryName } from '@/lib/countries';
import { ErrorNote, Loading, PageHeader, Tabs } from '@/components/ui';
import { KycBadge } from '@/components/admin/RequestBadges';
import { formatRelative, humanize } from '@/lib/format';

type Filter = Exclude<KycStatus, 'DRAFT'> | 'ALL';

export default function KycListPage() {
  const [filter, setFilter] = useState<Filter>('SUBMITTED');
  const { data, error } = useApi<{
    profiles: Array<{
      workspace: { id: string; name: string };
      status: KycStatus;
      entityType: KycEntityType;
      legalName: string;
      country: string;
      documentCount: number;
      submittedAt: string | null;
    }>;
  }>(`/admin/super/kyc${filter === 'ALL' ? '' : `?status=${filter}`}`);
  return (
    <>
      <PageHeader
        title="KYC review"
        description="Identity documents customers sent so we can issue them a phone number. Opening a document is recorded in the audit log."
      />
      <div className="mb-4">
        <Tabs<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'SUBMITTED', label: 'To review' },
            { value: 'APPROVED', label: 'Approved' },
            { value: 'REJECTED', label: 'Sent back' },
            { value: 'ALL', label: 'All' },
          ]}
        />
      </div>
      {error ? (
        <ErrorNote message={error.message} />
      ) : !data ? (
        <Loading />
      ) : data.profiles.length === 0 ? (
        <p className="card card-pad text-center text-muted">Nothing here.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Customer</th>
                <th scope="col">Legal name</th>
                <th scope="col">Country</th>
                <th scope="col">Documents</th>
                <th scope="col">Status</th>
                <th scope="col">Sent</th>
              </tr>
            </thead>
            <tbody>
              {data.profiles.map((p) => (
                <tr key={p.workspace.id}>
                  <td>
                    <Link
                      href={`/admin/kyc/${p.workspace.id}`}
                      className="font-semibold hover:text-brand-700"
                    >
                      {p.workspace.name}
                    </Link>
                  </td>
                  <td className="text-ink-soft">
                    {p.legalName}
                    <p className="text-xs text-muted">{humanize(p.entityType)}</p>
                  </td>
                  <td className="text-ink-soft">{countryName(p.country)}</td>
                  <td className="num">{p.documentCount}</td>
                  <td>
                    <KycBadge status={p.status} />
                  </td>
                  <td className="text-muted">{formatRelative(p.submittedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
