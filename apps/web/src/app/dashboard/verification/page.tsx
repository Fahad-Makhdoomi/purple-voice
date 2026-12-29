'use client';

import Link from 'next/link';
import type { KycView } from '@pv/shared';
import { useApi } from '@/lib/use-api';
import { ErrorNote, Loading, PageHeader, Section } from '@/components/ui';
import { KycForm } from '@/components/onboarding/KycForm';
import type { OnboardingState } from '@/components/onboarding/ProfileForm';

export default function VerificationPage() {
  const { data, error, reload } = useApi<{ kyc: KycView }>('/app/kyc');
  const onboarding = useApi<OnboardingState>('/app/onboarding');
  const profile = onboarding.data?.profile;
  const sent = data?.kyc.status === 'SUBMITTED' || data?.kyc.status === 'APPROVED';

  return (
    <>
      <PageHeader
        title="Verification"
        description="Carriers must know who uses each phone number. We check your details once, before we issue your first number."
        actions={
          sent && (
            <Link href="/dashboard/numbers" className="btn btn-primary">
              Go to phone numbers
            </Link>
          )
        }
      />
      {error ? (
        <ErrorNote message={error.message} />
      ) : !data || !onboarding.data ? (
        <Loading />
      ) : (
        <Section className="max-w-3xl">
          <KycForm
            kyc={data.kyc}
            defaults={{ company: profile?.company, name: profile?.name, country: profile?.country }}
            onChange={reload}
          />
        </Section>
      )}
    </>
  );
}
