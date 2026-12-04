// W21 · Account settings (design/canvas/W21-AccountSettings.dc.html): profile, password and
// signed-in devices for everyone; members of the organisation for organisation users.
import type { Metadata } from 'next';
import Link from 'next/link';
import { authedGet, authedGetOptional, publicGetOptional } from '@/lib/api/server';
import type { DeviceSession, Me, OrgMember, OrgProfile } from '@/lib/api/types';
import { isCoordinator, isOrgAdmin } from '@/lib/roles';
import { PasswordForm, ProfileForm, PublicEmailForm, Sessions } from './AccountForms';
import { MembersSection } from './MembersSection';
import { SectionNav } from './SectionNav';
import styles from './account.module.css';

export const metadata: Metadata = { title: 'Account settings' };

export default async function AccountPage() {
  const me = await authedGet<Me>('/me');
  // Members are managed by organisation admins; coordinators' teams are set up by the platform admin.
  const orgTeam = me.org && !isCoordinator(me) ? me.org : null;
  const orgAdmin = orgTeam && isOrgAdmin(me) ? orgTeam : null;
  const [sessions, members, orgProfile] = await Promise.all([
    authedGetOptional<{ items: DeviceSession[] }>('/me/sessions'),
    orgTeam ? authedGetOptional<{ items: OrgMember[] }>('/org/members') : null,
    // The current public address, for organisation admins (pending organisations have no public page).
    orgAdmin && orgAdmin.status !== 'pending' ? publicGetOptional<OrgProfile>(`/organisations/${encodeURIComponent(orgAdmin.slug)}`) : null,
  ]);
  const memberRows = members?.items ?? null;
  // An account made with "Continue with Google" has no password until one is set (contract 2026-11-21).
  const hasPassword = me.signIn?.password !== false;
  const withGoogle = me.signIn?.google === true;
  const signInText = !hasPassword
    ? 'You sign in with Google. Set a password to sign in with it and a 6-digit code sent to your work email as well.'
    : withGoogle
      ? 'Sign in with your password and a 6-digit code sent to your work email, or with Google.'
      : 'Every sign-in needs your password and a 6-digit code sent to your work email.';
  const sections = [
    { id: 'profile', label: 'Profile' },
    { id: 'signin', label: 'Password and sign-in' },
    ...(orgTeam ? [{ id: 'members', label: memberRows ? `Members · ${memberRows.filter((m) => m.status !== 'deactivated').length}` : 'Members' }] : []),
    { id: 'notifications', label: 'Notifications', href: '/notifications' },
  ];

  return (
    <div className={styles.page}>
      <div className={styles.titleBlock}>
        <span className={styles.eyebrow}>ACCOUNT</span>
        <h1 className={styles.h1}>Settings</h1>
      </div>
      <SectionNav sections={sections} />

      <div className={styles.sections}>
        <section id="profile" aria-labelledby="profile-h" className={styles.section}>
          <div className={styles.sectionIntro}>
            <h2 id="profile-h" className={styles.h2}>
              Your profile
            </h2>
            <p className={styles.introText}>
              {orgTeam
                ? 'Your name shows on entries you record, for coordinators only. The public sees the organisation, not you.'
                : 'Your name shows to other coordinators on the checks and decisions you record.'}
            </p>
          </div>
          <div className={styles.sectionBody}>
            <ProfileForm user={me.user} />
          </div>
        </section>

        <section id="signin" aria-labelledby="signin-h" className={styles.section}>
          <div className={styles.sectionIntro}>
            <h2 id="signin-h" className={styles.h2}>
              Password and sign-in
            </h2>
            <p className={styles.introText}>{signInText}</p>
            <p className={styles.introText}>
              <Link href="/account/delete">Delete your account</Link>
            </p>
          </div>
          <div className={styles.sectionBody}>
            {hasPassword ? (
              <PasswordForm userEmail={me.user.email} />
            ) : (
              <p className="callout" data-testid="no-password">
                This account has no password yet. <Link href="/sign-in/forgot">Set a password</Link>: we email a link to <bdi>{me.user.email}</bdi> that
                works for one hour.
              </p>
            )}
            <Sessions items={sessions?.items ?? null} />
          </div>
        </section>

        {orgTeam && (
          <section id="members" aria-labelledby="members-h" className={styles.section}>
            <div className={styles.sectionIntro}>
              <h2 id="members-h" className={styles.h2}>
                Members of {orgTeam.name}
              </h2>
              <p className={styles.introText}>
                Members record distributions, promises and uploads. Organisation admins also invite people, change access and edit the organisation
                profile.
              </p>
            </div>
            <div className={styles.sectionBody}>
              {orgAdmin && <PublicEmailForm initial={orgProfile?.contactEmail ?? ''} orgName={orgAdmin.name} />}
              {memberRows ? (
                <MembersSection
                  members={memberRows}
                  meId={me.user.id}
                  isAdmin={isOrgAdmin(me)}
                  isDev={process.env.NODE_ENV !== 'production'}
                  now={new Date().toISOString()}
                />
              ) : (
                <p className={styles.muted}>The member list could not be loaded. Reload the page to try again.</p>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
