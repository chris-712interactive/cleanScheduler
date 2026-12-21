import Link from 'next/link';
import { Container } from '@/components/layout/Container';
import { PageHeader } from '@/components/portal/PageHeader';
import { buildHelpPageMetadata } from '@/lib/help/metadata';
import styles from '@/components/marketing/help/help.module.scss';

const CONNECTOR_URL = 'https://cleanscheduler.com/api/mcp';

export const metadata = buildHelpPageMetadata({
  path: '/help/developers',
  title: 'Connect an AI app',
  description:
    'Add the Clean Scheduler connector, what it can read or change, role limits, and how to revoke it.',
});

export default function DeveloperHelpPage() {
  return (
    <main className={styles.page}>
      <Container size="md">
        <PageHeader
          title="Connect an AI app"
          description="A connection from Cursor, Grok Bot, or another AI app to one workspace. Read is the default."
          backHref="/help"
          backLabel="Help Center"
          breadcrumbs={[{ label: 'Help', href: '/help' }, { label: 'Developers' }]}
        />

        <article className={styles.article}>
          <h2>Address to add</h2>
          <p>
            In the AI app, add this remote server address:{' '}
            <a href={CONNECTOR_URL}>
              <code>{CONNECTOR_URL}</code>
            </a>
            . Use that address on the Clean Scheduler website. A company subdomain, the customer
            portal, and the admin site do not serve it.
          </p>

          <h2>What it can read</h2>
          <p>
            The connection can read visits, clients, quotes, invoices, and the marketing website in
            the one workspace chosen on the consent screen. Changes stay off unless you check Allow
            changes. That choice can create and update visits, clients, quotes, and notes. An owner
            or admin can also update website settings and pages. It cannot send email or text
            messages, or take payment. Entry codes, payment methods, and card or bank details are
            not included. A record that belongs to another workspace is not returned.
          </p>
          <p>The tools are:</p>
          <ul>
            <li>
              <strong>Visits.</strong> Upcoming visits in a date range, and one visit by id.
            </li>
            <li>
              <strong>Clients.</strong> Search by name, email, phone, or company, and read one
              client, including service addresses.
            </li>
            <li>
              <strong>Quotes.</strong> A list of quotes, optionally filtered by status.
            </li>
            <li>
              <strong>Invoices.</strong> A list of invoices, optionally filtered by status. The list
              can include the unpaid balance of open invoices in that workspace.
            </li>
            <li>
              <strong>Website.</strong> Publish state, appearance, site defaults, pages, and public
              URLs. Owners and admins can update those fields when changes are allowed.
            </li>
          </ul>

          <h2>Who can connect, and what each role sees</h2>
          <p>
            An active workspace member can connect: an owner, an admin, an employee, or a viewer.
            They sign in on the Clean Scheduler website, pick one workspace they belong to, and
            allow read access. A platform staff account cannot connect, and neither can a live
            support session.
          </p>
          <p>
            The app only receives what that person is allowed to see. Visits require schedule view,
            clients require customer view, quotes require quote view, and invoices require billing
            view. Those are the same view permissions as the workspace navigation. An employee is
            the exception: they only see visits assigned to them, and they do not see dollar
            amounts.
          </p>

          <h2>How to connect</h2>
          <ol>
            <li>
              Add <code>{CONNECTOR_URL}</code> in Cursor, Grok Bot, or another app that speaks this
              connector.
            </li>
            <li>Sign in with the workspace account when Clean Scheduler asks.</li>
            <li>
              On <strong>Connect an AI app</strong>, choose the workspace and choose{' '}
              <strong>Allow read access</strong>. The screen names where the browser returns,
              including <strong>Cursor / Grok Bot desktop app</strong> when the app is the Cursor
              desktop callback.
            </li>
          </ol>
          <p>
            The app connects with an authorization code and PKCE. Read access is{' '}
            <code>mcp:read</code>. Write access is <code>mcp:write</code> and stays off unless you
            check <strong>Allow changes</strong>. A read-only connection that calls a write tool is
            rejected.
          </p>

          <h2>How to revoke</h2>
          <p>
            An owner or admin opens the workspace, then <strong>Settings</strong>, then{' '}
            <strong>Connected AI apps</strong>, and chooses <strong>Revoke</strong>. That
            disconnects the app. The next request from that app is rejected. Revoking does not
            delete copies the app already received.
          </p>

          <h2>Security</h2>
          <ul>
            <li>The app must send a PKCE S256 challenge. There is no other sign-in method here.</li>
            <li>
              Clean Scheduler stores a SHA-256 hash of each access token and refresh token, not the
              token itself.
            </li>
            <li>An access token expires after one hour.</li>
            <li>
              A refresh token expires after 30 days. It rotates when it is used. Using an old
              refresh token revokes the whole connection.
            </li>
            <li>
              The return address must match the address registered for that app exactly. The only
              custom-scheme address accepted is the Cursor desktop callback. Other custom schemes,
              including <code>javascript:</code>, <code>data:</code>, and <code>file:</code>, are
              rejected.
            </li>
          </ul>

          <h2>Privacy, terms, and support</h2>
          <p>
            Connected AI apps are described in the <Link href="/privacy">Privacy Policy</Link> and
            the <Link href="/terms">Terms of Service</Link>. The third party&apos;s own terms and
            privacy policy apply to what that app does with the data. For help with the connector,
            email <a href="mailto:support@cleanscheduler.com">support@cleanscheduler.com</a>.
          </p>
        </article>
      </Container>
    </main>
  );
}
