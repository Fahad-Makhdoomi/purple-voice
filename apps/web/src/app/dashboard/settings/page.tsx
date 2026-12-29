'use client';

import { useApi } from '@/lib/use-api';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { Loading, PageHeader, Section, toast } from '@/components/ui';
import { Field } from '@/components/forms/Field';
import { PasswordSection } from '@/components/account/PasswordSection';
import { PrivacySection } from '@/components/account/PrivacySection';
import { ProfileForm, type OnboardingState } from '@/components/onboarding/ProfileForm';

export default function SettingsPage() {
  const { me, reload } = useSession();
  const { actingAsStaff, reload: reloadWs } = useWorkspace();
  const { data, setData } = useApi<OnboardingState>(actingAsStaff ? null : '/app/onboarding');

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid max-w-4xl gap-6">
        {!actingAsStaff && (
          <Section title="Profile and workspace">
            {!data ? (
              <Loading />
            ) : (
              <ProfileForm
                state={data}
                submitLabel="Save"
                onSaved={async (next) => {
                  setData(next);
                  await Promise.all([reload(), reloadWs()]);
                  toast('Saved');
                }}
              >
                <Field
                  id="email"
                  label="Email"
                  help="Contact support to change your sign-in email."
                >
                  <input
                    id="email"
                    className="input"
                    value={me?.user.email ?? ''}
                    disabled
                    readOnly
                  />
                </Field>
              </ProfileForm>
            )}
          </Section>
        )}

        {!actingAsStaff && <PasswordSection />}
        {!actingAsStaff && <PrivacySection />}
        {actingAsStaff && (
          <p className="text-sm text-muted">
            Profile settings belong to the customer and aren&apos;t editable while acting as staff.
          </p>
        )}
      </div>
    </>
  );
}
