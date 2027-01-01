import { normalizePhoneToE164 } from '@/lib/sms/normalizePhoneNumber';

export type OfficeMessageChannel = 'portal' | 'text';

export type TextStartEligibility =
  { allowed: true; phone: string } | { allowed: false; reason: string };

export function textStartEligibility(input: {
  smsAllowed: boolean;
  inboundNumber: string | null;
  phone: string | null;
  optedIn: boolean;
  optedOut: boolean;
}): TextStartEligibility {
  if (!input.smsAllowed) {
    return {
      allowed: false,
      reason: 'Texting is included on Pro with an active subscription.',
    };
  }
  if (!input.inboundNumber?.trim()) {
    return {
      allowed: false,
      reason: 'Save a receiving text number on Text messages first.',
    };
  }
  const phone = normalizePhoneToE164(input.phone ?? '');
  if (!phone) {
    return { allowed: false, reason: 'This customer has no mobile number.' };
  }
  if (!input.optedIn) {
    return { allowed: false, reason: 'This customer has not opted in to texts.' };
  }
  if (input.optedOut) {
    return {
      allowed: false,
      reason: 'This number has opted out of texts. They can text START to opt back in.',
    };
  }
  return { allowed: true, phone };
}

export function portalDeliverySummary(input: {
  emailStatus: 'sent' | 'skipped' | 'failed';
  emailReason?: 'not_configured' | 'disabled' | 'no_email' | 'suppressed';
  invited: boolean;
  inviteFailed: boolean;
  inviteNotEmailed?: boolean;
}): string {
  const parts = ['Saved in the portal.'];

  if (input.emailStatus === 'sent' && input.invited) {
    parts.push('Emailed the customer with a portal invite.');
  } else if (input.emailStatus === 'sent') {
    parts.push('Emailed the customer.');
  } else if (input.emailReason === 'disabled') {
    parts.push('The email notice is off, so no message email was sent.');
  } else if (input.emailReason === 'no_email') {
    parts.push('This customer has no email address, so no email was sent.');
  } else if (input.emailReason === 'not_configured') {
    parts.push('Email is not configured on this server, so no email was sent.');
  } else if (input.emailReason === 'suppressed') {
    parts.push('Outbound email is suppressed, so no email was sent.');
  } else if (input.emailStatus === 'failed') {
    parts.push('The email could not be sent.');
  }

  if (input.invited && input.emailStatus !== 'sent') {
    parts.push('A portal invite was emailed so they can join and read it.');
  } else if (input.inviteNotEmailed) {
    parts.push('A portal invite is ready, but the invite email was not sent.');
  } else if (input.inviteFailed) {
    parts.push('A portal invite could not be sent.');
  }

  return parts.join(' ');
}

export function compareInboxActivity(leftAt: string, rightAt: string): number {
  return rightAt.localeCompare(leftAt);
}
