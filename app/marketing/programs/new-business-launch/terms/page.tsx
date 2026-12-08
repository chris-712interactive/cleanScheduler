import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { Stack } from '@/components/layout/Stack';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingNav } from '@/components/marketing/MarketingNav';
import { PLATFORM_TIER_ENTITLEMENTS } from '@/lib/billing/entitlements';
import { formatLegalBusinessAddress, LEGAL_CONTACT_EMAIL, PRODUCT_NAME } from '@/lib/legal/site';
import { buildMarketingPageMetadata } from '@/lib/marketing/marketingPageMetadata';
import {
  LAUNCH_RUBRIC_CRITERIA,
  NEW_BUSINESS_LAUNCH_AWARD_MONTHS,
  NEW_BUSINESS_LAUNCH_ELIGIBILITY_MONTHS,
  NEW_BUSINESS_LAUNCH_PATH,
  NEW_BUSINESS_LAUNCH_PROGRAM_NAME,
  NEW_BUSINESS_LAUNCH_PROOF_MAX_BYTES,
  NEW_BUSINESS_LAUNCH_SIGNED_URL_SECONDS,
  NEW_BUSINESS_LAUNCH_SPONSOR_NAME,
  NEW_BUSINESS_LAUNCH_SPONSOR_PLACE,
  NEW_BUSINESS_LAUNCH_TERMS_PATH,
  NEW_BUSINESS_LAUNCH_TERMS_UPDATED,
} from '@/lib/programs/newBusinessLaunch';
import styles from '../program.module.scss';

const SUPPORT_EMAIL = 'support@cleanscheduler.com';
const PROOF_MEGABYTES = NEW_BUSINESS_LAUNCH_PROOF_MAX_BYTES / (1024 * 1024);
const STARTER_MONTHLY_USD = PLATFORM_TIER_ENTITLEMENTS.starter.monthlyPriceUsd;
const AWARD_LIST_VALUE_USD = STARTER_MONTHLY_USD * NEW_BUSINESS_LAUNCH_AWARD_MONTHS;

const SECTIONS = [
  { id: 'sponsor', title: '1. Sponsor' },
  { id: 'agreement', title: '2. Binding agreement' },
  { id: 'eligibility', title: '3. Eligibility' },
  { id: 'cycles', title: '4. Application period and monthly cycles' },
  { id: 'how-to-apply', title: '5. How to apply, and proof of registration' },
  { id: 'judging', title: '6. Judging criteria and process' },
  { id: 'verification', title: '7. Winner verification and notification' },
  { id: 'prize', title: '8. Prize details' },
  { id: 'taxes', title: '9. Taxes' },
  { id: 'impact', title: '10. Impact reporting and check-ins' },
  { id: 'publicity', title: '11. Publicity consent' },
  { id: 'privacy', title: '12. Privacy' },
  { id: 'proof-handling', title: '13. Proof document handling and retention' },
  { id: 'disqualification', title: '14. Disqualification and fraud' },
  { id: 'release', title: '15. Release and limitation of liability' },
  { id: 'warranties', title: '16. Disclaimer of warranties' },
  { id: 'disputes', title: '17. Disputes' },
  { id: 'modification', title: '18. Modification, suspension, or termination' },
  { id: 'severability', title: '19. Severability and entire agreement' },
  { id: 'winners-list', title: '20. Winners list request' },
  { id: 'contact', title: '21. Contact' },
] as const;

const pageTitle = `${NEW_BUSINESS_LAUNCH_PROGRAM_NAME} Official Rules`;
const pageDescription = `Official Rules for the skill-based ${NEW_BUSINESS_LAUNCH_PROGRAM_NAME}. No purchase necessary. One monthly winner may receive ${NEW_BUSINESS_LAUNCH_AWARD_MONTHS} months of ${PRODUCT_NAME} Starter at no charge.`;

export const metadata = buildMarketingPageMetadata({
  path: NEW_BUSINESS_LAUNCH_TERMS_PATH,
  title: pageTitle,
  description: pageDescription,
});

export default function NewBusinessLaunchTermsPage() {
  return (
    <>
      <MarketingNav />
      <main className={styles.main}>
        <section className={styles.section}>
          <Container size="md">
            <Stack gap={4} className={styles.rules}>
              <p className={styles.note}>Last updated {NEW_BUSINESS_LAUNCH_TERMS_UPDATED}.</p>
              <h1 className={styles.title}>{pageTitle}</h1>
              <p className={styles.copy}>
                These Official Rules govern the {NEW_BUSINESS_LAUNCH_PROGRAM_NAME} (the
                &quot;Program&quot;), a skill-based award. The Program is not a lottery,
                sweepstakes, or game of chance. No purchase is necessary to apply, and a purchase
                does not improve an applicant&apos;s chance of being selected. Sponsor judges
                complete applications on merit.
              </p>
              <nav aria-label="Official Rules">
                <ol className={styles.toc}>
                  {SECTIONS.map((section) => (
                    <li key={section.id}>
                      <a className={styles.inlineLink} href={`#${section.id}`}>
                        {section.title}
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>

              <h2 className={styles.ruleHeading} id="sponsor">
                1. Sponsor
              </h2>
              <p className={styles.copy}>
                The Program is sponsored by {NEW_BUSINESS_LAUNCH_SPONSOR_NAME},{' '}
                {NEW_BUSINESS_LAUNCH_SPONSOR_PLACE} (&quot;Sponsor&quot;), which operates{' '}
                {PRODUCT_NAME}. The published mailing address on this website is{' '}
                {formatLegalBusinessAddress()}. Sponsor has not published a separate street address
                in {NEW_BUSINESS_LAUNCH_SPONSOR_PLACE} on this site. The public program description
                is at{' '}
                <Link className={styles.inlineLink} href={NEW_BUSINESS_LAUNCH_PATH}>
                  {NEW_BUSINESS_LAUNCH_PATH}
                </Link>
                .
              </p>

              <h2 className={styles.ruleHeading} id="agreement">
                2. Binding agreement
              </h2>
              <p className={styles.copy}>
                By submitting an application, the applicant agrees to these Official Rules and to
                the decisions of Sponsor, which are final on matters of eligibility, scoring,
                verification, and award. If the applicant submits on behalf of a business, the
                applicant represents that the applicant has authority to bind that business. These
                Official Rules are a contract between Sponsor and the applicant. They do not create
                a partnership, employment relationship, or franchise.
              </p>

              <h2 className={styles.ruleHeading} id="eligibility">
                3. Eligibility
              </h2>
              <p className={styles.copy}>
                The Program is open to a cleaning business that is a legal entity registered with a
                U.S. state or the District of Columbia, whose formation or registration date is
                within the last {NEW_BUSINESS_LAUNCH_ELIGIBILITY_MONTHS} calendar months, including
                the anniversary day, measured as a UTC calendar date. A future registration date is
                not eligible. The natural person who submits the application must be at least 18
                years old and the age of majority in the person&apos;s place of residence. The
                applicant must provide a true legal name, registration number, owner name, email,
                phone, city, services, and a plans and community impact answer.
              </p>
              <p className={styles.copy}>
                The following are not eligible: Sponsor; its affiliates; their employees, officers,
                and contractors who work on the Program; and members of those persons&apos;
                households. Sponsor may ask for information to confirm this representation. The
                application form does not ask for the applicant&apos;s date of birth. The Program is
                void where prohibited.
              </p>
              <p className={styles.copy}>
                One open application is allowed per email address and per registration number in a
                monthly cycle. An application that is not rejected occupies that slot. A rejected
                application does not block a later application. A business may receive the award
                once. The software enforces one award row per winning application and per workspace.
              </p>

              <h2 className={styles.ruleHeading} id="cycles">
                4. Application period and monthly cycles
              </h2>
              <p className={styles.copy}>
                Sponsor accepts applications on an ongoing basis. The software groups them into
                monthly cycles. A cycle is the calendar month in Coordinated Universal Time (UTC).
                It is stored as the first calendar day of that UTC month. An application joins the
                UTC month in which it is received. The controlling clock is UTC, not a local clock
                in America/New_York. For convenience, 00:00 UTC on the first of a month is 7:00 p.m.
                Eastern Standard Time, or 8:00 p.m. Eastern Daylight Time, on the preceding evening.
                Sponsor&apos;s place of business is in Florida, which observes America/New_York, but
                that zone does not change the UTC cycle boundary in the software.
              </p>
              <p className={styles.copy}>
                Sponsor reviews the cycle during that month and records one winner before relying on
                the next cycle. The software does not close the form at a published hour. An
                application received after 23:59:59 UTC on the last day of a month is stored in the
                next UTC month.
              </p>

              <h2 className={styles.ruleHeading} id="how-to-apply">
                5. How to apply, and proof of registration
              </h2>
              <p className={styles.copy}>
                Apply on the public form linked from the program page. There is no fee. The form
                asks for the business legal name, state of registration, formation or registration
                date, registration number, owner name, email, phone, city, services, and a plans and
                community impact answer of at least 20 and at most 2,000 characters. An employer
                identification number is optional. The form also requires one proof file.
              </p>
              <p className={styles.copy}>
                The proof file must be a PDF, JPG, or PNG. The server reads the file bytes and
                accepts the file only when those bytes match that type and the file extension
                matches. The maximum size is {PROOF_MEGABYTES} MB (
                {NEW_BUSINESS_LAUNCH_PROOF_MAX_BYTES.toLocaleString('en-US')} bytes). A file that
                fails this check is not stored. Sponsor may reject an application whose proof does
                not match the registration facts in the form.
              </p>

              <h2 className={styles.ruleHeading} id="judging">
                6. Judging criteria and process
              </h2>
              <p className={styles.copy}>
                This is a merit review. It is not a random drawing. Sponsor scores each complete
                eligible application on three criteria. Each criterion is scored from 1 to 5. The
                criteria have equal weight. The software does not apply a different weight to any
                criterion. The criteria are:
              </p>
              <ul className={styles.list}>
                {LAUNCH_RUBRIC_CRITERIA.map((criterion) => (
                  <li key={criterion.key}>
                    <strong>{criterion.label}.</strong> {criterion.detail}
                  </li>
                ))}
              </ul>
              <p className={styles.copy}>
                Sponsor may add notes. A winner cannot be recorded until those three scores are
                saved. Sponsor designates one winner for the cycle in its sole discretion, based on
                that review. The software enforces one winner status per cycle. It does not
                automatically select the highest total. Sponsor&apos;s decision is final. If no
                application is eligible, or none meets Sponsor&apos;s standard, Sponsor may make no
                award for that cycle. Sponsor may mark other applications verified, rejected, or
                alternate.
              </p>

              <h2 className={styles.ruleHeading} id="verification">
                7. Winner verification and notification
              </h2>
              <p className={styles.copy}>
                Sponsor may verify the registration, the proof, the owner, and that the business
                cleans homes, commercial spaces, or both. Potential winners are notified at the
                email on the application. The winner must respond by the date stated in that notice
                and must identify the {PRODUCT_NAME} workspace that should receive the award. The
                software does not impose a fixed number of days. If the notice does not state a
                date, the winner must respond within a reasonable time. If the winner does not
                respond, does not pass verification, or is ineligible, Sponsor may designate an
                alternate and apply the same process. Sponsor may decide not to name an alternate.
              </p>

              <h2 className={styles.ruleHeading} id="prize">
                8. Prize details
              </h2>
              <p className={styles.copy}>
                The prize is {NEW_BUSINESS_LAUNCH_AWARD_MONTHS} months of the {PRODUCT_NAME} Starter
                subscription at no charge. Sponsor applies a coupon of 100% off, with a repeating
                duration of {NEW_BUSINESS_LAUNCH_AWARD_MONTHS} months, limited to the Starter
                product only. If the winner&apos;s workspace already has a Starter subscription,
                Sponsor attaches that coupon to the subscription. That update sets the
                subscription&apos;s discount to this coupon. If the workspace has no subscription,
                Sponsor creates a one-time promotion code for Starter checkout. The software refuses
                to attach the award to a subscription that is not on Starter.
              </p>
              <p className={styles.copy}>
                The published Starter monthly price in the plan catalog is ${STARTER_MONTHLY_USD}.
                Six months of that price is ${AWARD_LIST_VALUE_USD}. That figure is an approximate
                retail value only. If the published Starter list price changes, the prize remains{' '}
                {NEW_BUSINESS_LAUNCH_AWARD_MONTHS} months of the then-current Starter list price. It
                is not cash, and it has no cash value. The prize is not transferable. Sponsor will
                not pay the winner the unused portion. Sponsor may substitute a prize of equal value
                if the Starter plan is withdrawn, but the software does not do that automatically.
              </p>
              <p className={styles.copy}>
                When the {NEW_BUSINESS_LAUNCH_AWARD_MONTHS} months end, Starter bills at the
                then-current list price unless the winner cancels before then. Cancellation is the
                winner&apos;s responsibility. If the winner cancels, the remaining complimentary
                months end with the subscription and are not refunded in cash. If the winner moves
                off Starter, the coupon does not discount another plan, because it is limited to the
                Starter product. The prize is one per business.
              </p>

              <h2 className={styles.ruleHeading} id="taxes">
                9. Taxes
              </h2>
              <p className={styles.copy}>
                The winner is responsible for any federal, state, or local taxes on the prize.
                Sponsor may require a completed tax form if the law requires one. Sponsor does not
                provide tax advice.
              </p>

              <h2 className={styles.ruleHeading} id="impact">
                10. Impact reporting and check-ins
              </h2>
              <p className={styles.copy}>
                The winner agrees to a short check-in at {NEW_BUSINESS_LAUNCH_AWARD_MONTHS} months
                and at 12 months. The check-in asks for jobs added and customers served, and records
                whether the workspace was still active and still subscribed. In the current
                software, Sponsor enters that check-in. The winner agrees that Sponsor may use
                aggregated results for grant applications and community business-development
                reports. Sponsor may name the winner in those reports only as these Official Rules
                and a separate publicity consent allow.
              </p>

              <h2 className={styles.ruleHeading} id="publicity">
                11. Publicity consent
              </h2>
              <p className={styles.copy}>
                Publicity is opt-in. The application form does not collect a publicity consent. If
                Sponsor wants to use the winner&apos;s name, city, or a statement in public
                materials, Sponsor will request that permission separately. The winner may decline.
                Declining publicity does not by itself cancel the prize.
              </p>

              <h2 className={styles.ruleHeading} id="privacy">
                12. Privacy
              </h2>
              <p className={styles.copy}>
                Sponsor handles personal information as described in the{' '}
                <Link className={styles.inlineLink} href="/privacy">
                  Privacy Policy
                </Link>
                . The application email is used to send one confirmation when email delivery is on,
                and to contact a potential winner. The confirmation does not mean the business was
                selected.
              </p>

              <h2 className={styles.ruleHeading} id="proof-handling">
                13. Proof document handling and retention
              </h2>
              <p className={styles.copy}>
                Proof files are stored in a private storage bucket. They are not public. Sponsor
                staff read a file through a signed address that lasts{' '}
                {NEW_BUSINESS_LAUNCH_SIGNED_URL_SECONDS} seconds. Anonymous visitors and customer or
                workspace accounts cannot read the application tables. The software does not publish
                an automatic deletion date. Sponsor keeps the file for as long as it needs the file
                to administer the Program, verify eligibility, and meet legal duties, and then
                deletes it or retains it only as the Privacy Policy and law require.
              </p>

              <h2 className={styles.ruleHeading} id="disqualification">
                14. Disqualification and fraud
              </h2>
              <p className={styles.copy}>
                Sponsor may disqualify an application or a winner for an untrue statement, proof
                that does not match the registration, a business that is not a cleaning business,
                more than one open application for the same email or registration number in a cycle,
                tampering, or abuse of the form. A disqualified winner forfeits the prize. Sponsor
                may name an alternate or make no award.
              </p>

              <h2 className={styles.ruleHeading} id="release">
                15. Release and limitation of liability
              </h2>
              <p className={styles.copy}>
                To the fullest extent the law allows, the applicant releases Sponsor and its
                members, employees, and contractors from claims arising out of the application, the
                review, the prize, or the later Starter subscription, including network failures and
                lost applications. Sponsor is not liable for indirect, incidental, special,
                consequential, or punitive damages, or for lost profits. Sponsor&apos;s total
                liability arising out of the Program will not exceed the approximate retail value of
                the prize described in section 8. Some states do not allow certain limitations. In
                those states, the limitation applies only as far as the law allows.
              </p>

              <h2 className={styles.ruleHeading} id="warranties">
                16. Disclaimer of warranties
              </h2>
              <p className={styles.copy}>
                The Program and the prize are provided as available. Sponsor does not warrant that
                the form, the review, or {PRODUCT_NAME} will be uninterrupted or error-free. Except
                for any warranty that cannot legally be disclaimed, Sponsor disclaims implied
                warranties of merchantability, fitness for a particular purpose, and
                non-infringement. The Starter subscription, after the complimentary months, is
                governed by the {PRODUCT_NAME} terms of service.
              </p>

              <h2 className={styles.ruleHeading} id="disputes">
                17. Disputes
              </h2>
              <p className={styles.copy}>
                These Official Rules are governed by the laws of the State of Florida, excluding
                conflict-of-law rules. Exclusive venue for a dispute that is not subject to a
                different written agreement lies in the state or federal courts located in Lee
                County, Florida. The applicant consents to personal jurisdiction there. Claims must
                be brought on an individual basis. The applicant may not bring a claim as a
                plaintiff or class member in a class, collective, or representative action. If a
                court finds that the individual-claim provision is unenforceable for a particular
                claim, that claim must proceed in court and the rest of this section still applies.
              </p>

              <h2 className={styles.ruleHeading} id="modification">
                18. Modification, suspension, or termination
              </h2>
              <p className={styles.copy}>
                Sponsor may modify, suspend, or end the Program if the form fails, fraud is
                suspected, or Sponsor stops offering Starter. A change applies to applications
                received after the change is posted, except where the law requires otherwise.
                Sponsor will not revoke a coupon that has already been applied to a Starter
                subscription except as these Official Rules allow for disqualification.
              </p>

              <h2 className={styles.ruleHeading} id="severability">
                19. Severability and entire agreement
              </h2>
              <p className={styles.copy}>
                If a provision of these Official Rules is unenforceable, the remaining provisions
                stay in effect. These Official Rules, the Privacy Policy, and the {PRODUCT_NAME}{' '}
                terms of service that govern the subscription are the entire agreement for the
                Program. They replace prior public descriptions of the Program to the extent those
                descriptions conflict. The program page and these Official Rules are meant to be
                read together. If they conflict on eligibility, proof, cycles, scoring, or the
                prize, these Official Rules control.
              </p>

              <h2 className={styles.ruleHeading} id="winners-list">
                20. Winners list request
              </h2>
              <p className={styles.copy}>
                For six months after a cycle closes, a person may request the winner&apos;s business
                name and city for that cycle by emailing {SUPPORT_EMAIL} with the subject line
                &quot;{NEW_BUSINESS_LAUNCH_PROGRAM_NAME} winners list&quot; and the UTC month.
                Sponsor may withhold a name if the winner has not agreed to publicity and the law
                does not require disclosure.
              </p>

              <h2 className={styles.ruleHeading} id="contact">
                21. Contact
              </h2>
              <p className={styles.copy}>
                Questions about the Program: {SUPPORT_EMAIL}. Privacy and other legal requests:{' '}
                {LEGAL_CONTACT_EMAIL}. Mail may be sent to {formatLegalBusinessAddress()}. Please do
                not mail proof of registration. Proof is accepted only through the application form.
              </p>
            </Stack>
          </Container>
        </section>
      </main>
      <MarketingFooter />
    </>
  );
}
