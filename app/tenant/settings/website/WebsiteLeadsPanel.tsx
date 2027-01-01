'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { StatusPill } from '@/components/ui/StatusPill';
import { updateWebsiteLeadStatusAction, type WebsiteActionState } from './actions';
import styles from './website-settings.module.scss';

type LeadItem = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  address: string | null;
  serviceInterest: string | null;
  preferredDate: string | null;
  preferredTime: string | null;
  homeSize: string | null;
  message: string | null;
  status: string;
  createdAt: string;
};

export function WebsiteLeadsPanel({
  tenantSlug,
  leads,
  canManage = true,
}: {
  tenantSlug: string;
  leads: LeadItem[];
  canManage?: boolean;
}) {
  const [state, formAction, pending] = useActionState<WebsiteActionState, FormData>(
    updateWebsiteLeadStatusAction,
    {},
  );
  useFeedbackToast({ error: state.error, success: state.success, pending });

  if (leads.length === 0) {
    return (
      <section className={styles.settingsSection}>
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>Leads</h2>
          <p className={styles.sectionLead}>Contact form submissions from your public website.</p>
        </header>
        <p className={styles.sectionLead}>No leads yet.</p>
      </section>
    );
  }

  return (
    <section className={styles.settingsSection}>
      <header className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>Leads</h2>
        <p className={styles.sectionLead}>Contact form submissions from your public website.</p>
      </header>

      <table className={styles.leadsTable}>
        <thead>
          <tr>
            <th scope="col">Contact</th>
            <th scope="col">Request</th>
            <th scope="col">Status</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((lead) => (
            <tr key={lead.id}>
              <td>
                <strong>{lead.name}</strong>
                <br />
                {lead.email}
                {lead.phone ? (
                  <>
                    <br />
                    {lead.phone}
                  </>
                ) : null}
                {lead.address ? (
                  <>
                    <br />
                    {lead.address}
                  </>
                ) : null}
              </td>
              <td>
                {lead.serviceInterest ? (
                  <p className={styles.leadMeta}>Service: {lead.serviceInterest}</p>
                ) : null}
                {lead.preferredDate ? (
                  <p className={styles.leadMeta}>Preferred date: {lead.preferredDate}</p>
                ) : null}
                {lead.preferredTime ? (
                  <p className={styles.leadMeta}>Preferred time: {lead.preferredTime}</p>
                ) : null}
                {lead.homeSize ? (
                  <p className={styles.leadMeta}>Home size: {lead.homeSize}</p>
                ) : null}
                <p className={styles.leadNote}>{lead.message ?? '—'}</p>
              </td>
              <td>
                <StatusPill
                  tone={
                    lead.status === 'new'
                      ? 'warning'
                      : lead.status === 'contacted'
                        ? 'neutral'
                        : 'success'
                  }
                >
                  {lead.status}
                </StatusPill>
              </td>
              <td>
                <div className={styles.leadActions}>
                  {canManage && lead.status !== 'converted' && lead.status !== 'closed' ? (
                    <Button as={Link} href={`/quotes/new?lead=${lead.id}`} size="sm">
                      Create quote
                    </Button>
                  ) : null}
                  {canManage && lead.status === 'new' ? (
                    <form action={formAction}>
                      <input type="hidden" name="tenant_slug" value={tenantSlug} />
                      <input type="hidden" name="lead_id" value={lead.id} />
                      <input type="hidden" name="status" value="contacted" />
                      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
                        Mark contacted
                      </Button>
                    </form>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
