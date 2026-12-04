// Privacy policy (no board; text-page style of W06 and W22). A draft for legal review: the
// organisation responsible and its contact address are still to be named.
// The phone apps link here for the App Store and Play privacy policy address.
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '@/components/TextPage.module.css';

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What Rana collects, what is public, what stays private, how long it is kept and who to contact.',
  alternates: { canonical: '/privacy' },
};

/** When this text last changed. */
const CHANGED = '20 November 2026';

const KEPT: { what: string; detail: string; who: string; howLong: string }[] = [
  {
    what: 'Your account',
    detail:
      'Name, work email, job title, phone number if you give one, your organisation and role. Your password is stored only as a one-way hash.',
    who: 'You, the admins of your organisation and coordinators. Never public.',
    howLong: 'While the account is open. Removed when a deletion request is completed; history lines keep the name as written.',
  },
  {
    what: 'Signing in',
    detail:
      'The 6-digit codes we email, the browser or app you signed in with, and your network address, shortened before it is stored.',
    who: 'You (the Account page lists your sessions) and the people who run the service, for security.',
    howLong: 'Codes: 10 minutes. Sessions: up to 30 days. Security records: period to be confirmed.',
  },
  {
    what: 'What your organisation reports',
    detail:
      'Deliveries, promises and assessments: items, quantities, dates, district and village, households reached and totals reached (counts only).',
    who: 'Everyone. This is the public record, under your organisation’s name, never your own.',
    howLong: 'Permanently. A correction adds a new version with a reason; nothing is deleted.',
  },
  {
    what: 'Evidence',
    detail: 'The GPS point of a delivery, photos, signed distribution lists and notes to coordinators.',
    who: 'Your organisation and coordinators only. Never public, never in downloads or the API.',
    howLong: 'With the entry it belongs to. Period to be confirmed.',
  },
  {
    what: 'An application to join',
    detail:
      'The organisation’s details, your name, work email and phone. Nothing is created until you enter the code we email you.',
    who: 'Coordinators, who check the registration.',
    howLong: 'With the organisation’s record once a coordinator decides. Unconfirmed applications lapse after 10 minutes.',
  },
  {
    what: 'Visiting the public site',
    detail: 'No account and no cookies. The server sees your network address, as every web server does.',
    who: 'The people who run the service.',
    howLong: 'Used for rate limits and to stop abuse, not to follow your visits.',
  },
];

export default function PrivacyPage() {
  return (
    <>
      <main id="main" className={`page ${styles.page}`}>
        <section className={styles.intro} aria-labelledby="privacy-h">
          <h1 id="privacy-h" className={styles.h1}>
            Privacy
          </h1>
          <p className="callout callout-alert" role="note">
            <strong>Draft, to be reviewed.</strong> This text describes how Rana works today. It has not had a legal review yet, and the
            name of the organisation responsible for the data and its contact address are still to be added.
          </p>
          <p className={styles.lead}>
            Rana is a public record of aid delivered after disasters in Afghanistan. It is built so that the record can be public without
            holding personal details of the people who receive aid.
          </p>
          <p className={styles.stamp}>Last changed {CHANGED}</p>
        </section>

        <div className={styles.body}>
          <section className={styles.section} aria-labelledby="short">
            <h2 id="short" className="h2-22">
              In short
            </h2>
            <ul className={styles.list}>
              <li>We never ask for or store details of the people who receive aid.</li>
              <li>Staff of organisations give their name and work email to sign in. These are never published.</li>
              <li>Evidence (GPS points, photos, signed lists) stays with the organisation that reported it and the coordinators.</li>
              <li>What is public: deliveries, promises and organisation names, with places shown at the village centre.</li>
              <li>The only cookies are the ones that keep you signed in. No analytics, no advertising, no scripts from other sites.</li>
            </ul>
          </section>

          <section className={styles.section} aria-labelledby="kept">
            <h2 id="kept" className="h2-22">
              What we keep, who sees it and for how long
            </h2>
            <div className="table-scroll" tabIndex={0} role="region" aria-labelledby="kept">
              <table className={styles.table}>
                <thead>
                  <tr className={`${styles.row} ${styles.head}`}>
                    <th scope="col">What</th>
                    <th scope="col">Who can see it</th>
                    <th scope="col">How long</th>
                  </tr>
                </thead>
                <tbody>
                  {KEPT.map((k) => (
                    <tr key={k.what} className={styles.row}>
                      <th scope="row">
                        {k.what}
                        <span className={styles.desc}>{k.detail}</span>
                      </th>
                      <td>{k.who}</td>
                      <td>{k.howLong}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={styles.section} aria-labelledby="recipients">
            <h2 id="recipients" className="h2-22">
              People who receive aid
            </h2>
            <p className={styles.text}>
              Rana has no field for a recipient’s name, phone number, ID or tazkira number, or a household list. Who was reached is recorded
              as counts: families, women, men, girls, boys, female-headed families and people with disabilities.
            </p>
            <p className={styles.text}>
              A signed distribution list uploaded as evidence is a photo or PDF of a paper list, and it can show names and signatures. It is kept as a
              private file for the organisation and coordinators, is not read into the database and is never published. Only the fact that a list
              exists is public. Photos should show the goods and the place, not people’s faces.
            </p>
            <p className={styles.text}>Villages where fewer than 5 families were reached are shown together as “other places” on public pages.</p>
          </section>

          <section className={styles.section} aria-labelledby="public">
            <h2 id="public" className="h2-22">
              What is public
            </h2>
            <ul className={styles.list}>
              <li>
                Each delivery: the organisation, items and quantities, date, district and village, households reached, how well it is checked, and
                whether a photo or signed list exists.
              </li>
              <li>Each promise: the organisation, item, quantity, place and the date it is expected.</li>
              <li>
                Organisation profiles: name, type, provinces, and a contact address the organisation chooses. A staff member’s sign-in email is never
                shown.
              </li>
              <li>Places: coordinates rounded to the village centre, never the GPS point of a delivery.</li>
            </ul>
            <p className={styles.text}>
              Everything public can also be downloaded or read from the API, under Creative Commons Attribution 4.0. See{' '}
              <Link href="/data">Open data</Link>.
            </p>
          </section>

          <section className={styles.section} aria-labelledby="apps">
            <h2 id="apps" className="h2-22">
              The phone apps
            </h2>
            <p className={styles.text}>
              For evidence photos, the Android app opens the phone’s camera app, so it does not ask for the camera permission; the iPhone app asks to
              use the camera. Both apps ask for your location when you record where a delivery happened.
            </p>
            <p className={styles.text}>
              The apps blur the faces they find in evidence photos automatically, but they can miss some. Staff check each photo before it is sent;
              in the Android app they can tap to blur more. The iPhone app shows how many faces it blurred and refuses a photo
              when its face check fails; it has no manual blur yet, so staff retake a photo that still shows a face.
            </p>
            <p className={styles.text}>
              Entries that are not sent yet stay on the phone until they reach Rana. After an evidence photo or signed list is sent, the
              Android app keeps it on the phone for 30 days and then deletes it; the iPhone app deletes it as soon as Rana has it. The apps’
              data is left out of phone backups.
            </p>
          </section>

          <section className={styles.section} aria-labelledby="others">
            <h2 id="others" className="h2-22">
              Who else handles the data
            </h2>
            <p className={styles.text}>
              The servers that run Rana, and an email service that sends sign-in codes and notices. Both will be named here before this policy
              is published. We do not sell data and do not share it for advertising.
            </p>
          </section>

          <section className={styles.section} aria-labelledby="choices">
            <h2 id="choices" className="h2-22">
              Your choices
            </h2>
            <p className={styles.text}>
              On the Account page you can see and correct your name, phone number and job title, and end sessions on other devices. You can ask for a
              copy of what we hold about you, and you can <Link href="/account/delete">delete your account</Link>.
            </p>
          </section>

          <section className={styles.section} aria-labelledby="contact">
            <h2 id="contact" className="h2-22">
              Contact
            </h2>
            <p className={styles.text}>
              The organisation responsible for Rana data and its contact address will be added here before this policy is published.
            </p>
          </section>
        </div>
      </main>
    </>
  );
}
