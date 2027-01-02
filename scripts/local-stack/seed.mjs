/**
 * Deterministic QA tenants for the disposable local stack.
 * Refuses any URL that is not the local Supabase API or a loopback Postgres.
 * Auth claims are written to app_metadata only.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalStackEnv } from './local-only-url.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const accounts = JSON.parse(readFileSync(path.join(__dirname, 'qa-accounts.json'), 'utf8'));

const POINT = { latitude: 35.5951, longitude: -82.5515 };

export function utcInstantForZonedCivilTime(timeZone, year, month, day, hour, minute) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(
    format.formatToParts(new Date(utcGuess)).map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return new Date(utcGuess - (asUtc - utcGuess));
}

export function todayVisitWindow(timeZone, startHour, endHour, now = new Date()) {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(
    format.formatToParts(now).map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return {
    startsAt: utcInstantForZonedCivilTime(timeZone, year, month, day, startHour, 0).toISOString(),
    endsAt: utcInstantForZonedCivilTime(timeZone, year, month, day, endHour, 0).toISOString(),
  };
}

function fail(error, label) {
  const message = error?.message ?? String(error);
  throw new Error(`${label}: ${message}`);
}

async function must(promise, label) {
  const result = await promise;
  if (result.error) fail(result.error, label);
  return result.data;
}

function geocodeColumns(property) {
  const now = new Date().toISOString();
  if (property.geocode === 'ok') {
    return {
      latitude: property.latitude ?? POINT.latitude,
      longitude: property.longitude ?? POINT.longitude,
      geocode_status: 'ok',
      geocode_source: 'census',
      geocode_accuracy: 'address:L',
      geocoded_at: now,
      geocode_reason: null,
    };
  }
  if (property.geocode === 'no_match') {
    return {
      latitude: null,
      longitude: null,
      geocode_status: 'failed',
      geocode_source: null,
      geocode_accuracy: null,
      geocoded_at: now,
      geocode_reason: 'no_match',
    };
  }
  return {
    latitude: null,
    longitude: null,
    geocode_status: 'pending',
    geocode_source: null,
    geocode_accuracy: null,
    geocoded_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    geocode_reason: 'lookup_failed',
  };
}

async function ensureUser(admin, spec, tenantId) {
  const appMetadata = { app_role: spec.appRole };
  if (spec.role) {
    appMetadata.tenant_role = spec.role;
    appMetadata.current_tenant_id = tenantId;
  }
  const created = await admin.auth.admin.createUser({
    ...(spec.userId ? { id: spec.userId } : {}),
    email: spec.email,
    password: accounts.password,
    email_confirm: true,
    app_metadata: appMetadata,
    user_metadata: {},
  });
  let userId = created.data.user?.id ?? null;
  if (created.error || !userId) {
    const message = created.error?.message ?? 'no user id';
    if (!/already|exists|registered/i.test(message)) {
      throw new Error(`Could not create ${spec.email}: ${message}`);
    }
    const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
    if (listed.error) fail(listed.error, 'list users');
    const found = listed.data.users.find((user) => user.email?.toLowerCase() === spec.email);
    if (!found) throw new Error(`Could not find existing local user ${spec.email}`);
    const updated = await admin.auth.admin.updateUserById(found.id, {
      password: accounts.password,
      email_confirm: true,
      app_metadata: appMetadata,
      user_metadata: {},
    });
    if (updated.error) fail(updated.error, `update ${spec.email}`);
    userId = found.id;
  }

  const [firstName, ...rest] = spec.displayName.split(' ');
  await must(
    admin.from('user_profiles').upsert(
      {
        user_id: userId,
        app_role: spec.appRole,
        display_name: spec.displayName,
        first_name: firstName,
        last_name: rest.join(' ') || null,
      },
      { onConflict: 'user_id' },
    ),
    `profile ${spec.email}`,
  );

  if (spec.role) {
    await must(
      admin.from('tenant_memberships').upsert(
        {
          tenant_id: tenantId,
          user_id: userId,
          role: spec.role,
          is_active: true,
        },
        { onConflict: 'tenant_id,user_id' },
      ),
      `membership ${spec.email}`,
    );
  }
  return userId;
}

async function seedTenant(admin, workspace, members) {
  const existing = await must(
    admin.from('tenants').select('id').eq('slug', workspace.slug).maybeSingle(),
    `lookup ${workspace.slug}`,
  );
  if (existing && existing.id !== workspace.tenantId) {
    throw new Error(
      `Local tenant ${workspace.slug} already has a different id. Reset the local database and seed again.`,
    );
  }

  await must(
    admin.from('tenants').upsert(
      {
        id: workspace.tenantId,
        slug: workspace.slug,
        name: workspace.name,
        timezone: accounts.timeZone,
        is_active: true,
        latitude: workspace.latitude ?? null,
        longitude: workspace.longitude ?? null,
      },
      { onConflict: 'id' },
    ),
    `tenant ${workspace.slug}`,
  );

  const userIds = {};
  for (const member of members) {
    userIds[member.email] = await ensureUser(admin, member, workspace.tenantId);
  }

  const billing = {
    tenant_id: workspace.tenantId,
    status: workspace.billingStatus ?? 'active',
    platform_plan: Object.prototype.hasOwnProperty.call(workspace, 'platformPlan')
      ? workspace.platformPlan
      : 'business',
    billing_interval: Object.prototype.hasOwnProperty.call(workspace, 'billingInterval')
      ? workspace.billingInterval
      : 'month',
  };
  if (Object.prototype.hasOwnProperty.call(workspace, 'stripeSubscriptionStatus')) {
    billing.stripe_subscription_status = workspace.stripeSubscriptionStatus;
  }
  if (workspace.stripeCustomerId) billing.stripe_customer_id = workspace.stripeCustomerId;
  if (workspace.stripeSubscriptionId) {
    billing.stripe_subscription_id = workspace.stripeSubscriptionId;
  }
  if (workspace.activatedAt) billing.activated_at = workspace.activatedAt;

  await must(
    admin.from('tenant_billing_accounts').upsert(billing, { onConflict: 'tenant_id' }),
    `billing ${workspace.slug}`,
  );

  if (workspace.stripeSubscriptionStatus) {
    const stored = await must(
      admin
        .from('tenant_billing_accounts')
        .select('status, platform_plan, stripe_subscription_status, stripe_customer_id')
        .eq('tenant_id', workspace.tenantId)
        .maybeSingle(),
      `read billing ${workspace.slug}`,
    );
    if (
      stored?.stripe_subscription_status !== workspace.stripeSubscriptionStatus ||
      stored?.status !== billing.status ||
      stored?.platform_plan !== billing.platform_plan ||
      (workspace.stripeCustomerId && stored?.stripe_customer_id !== workspace.stripeCustomerId)
    ) {
      throw new Error(`Billing row for ${workspace.slug} was not stored as seeded.`);
    }
  }

  const settings = await must(
    admin
      .from('tenant_operational_settings')
      .update({ service_segment: workspace.segment })
      .eq('tenant_id', workspace.tenantId)
      .select('tenant_id'),
    `segment ${workspace.slug}`,
  );
  if (!settings?.length) {
    await must(
      admin.from('tenant_operational_settings').insert({
        tenant_id: workspace.tenantId,
        service_segment: workspace.segment,
      }),
      `segment insert ${workspace.slug}`,
    );
  }
  return userIds;
}

async function seedCustomers(admin, workspace, portalUserId) {
  for (const customer of Object.values(workspace.customers)) {
    await must(
      admin.from('customer_identities').upsert(
        {
          id: customer.identityId,
          auth_user_id: customer.portal ? portalUserId : null,
          email: customer.email,
          first_name: customer.firstName,
          last_name: customer.lastName,
          full_name: `${customer.firstName} ${customer.lastName}`,
        },
        { onConflict: 'id' },
      ),
      `identity ${customer.email}`,
    );
    await must(
      admin.from('customers').upsert(
        {
          id: customer.id,
          tenant_id: workspace.tenantId,
          customer_identity_id: customer.identityId,
          status: 'active',
        },
        { onConflict: 'id' },
      ),
      `customer ${customer.email}`,
    );
    await must(
      admin.from('customer_tenant_links').upsert(
        {
          customer_identity_id: customer.identityId,
          tenant_id: workspace.tenantId,
          customer_id: customer.id,
          is_primary: true,
        },
        { onConflict: 'customer_identity_id,tenant_id' },
      ),
      `link ${customer.email}`,
    );
  }

  for (const property of Object.values(workspace.properties)) {
    const customer = workspace.customers[property.customer];
    await must(
      admin.from('tenant_customer_properties').upsert(
        {
          id: property.id,
          tenant_id: workspace.tenantId,
          customer_id: customer.id,
          label: property.label,
          property_kind: property.kind,
          address_line1: property.line1,
          city: property.city,
          state: property.state,
          postal_code: property.postal,
          is_primary: property.primary,
          scheduling_override: property.schedulingOverride ?? null,
          ...geocodeColumns(property),
        },
        { onConflict: 'id' },
      ),
      `property ${property.label}`,
    );
  }
}

const DISPATCH_WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

async function seedDispatchHours(admin, workspace, userIds, members) {
  for (const member of members) {
    const userId = userIds[member.email];
    if (!userId) throw new Error(`No seeded member for dispatch hours ${member.email}.`);
    await must(
      admin.from('tenant_member_schedule_profiles').upsert(
        {
          tenant_id: workspace.tenantId,
          user_id: userId,
          use_tenant_default: false,
        },
        { onConflict: 'tenant_id,user_id' },
      ),
      `dispatch hours ${member.email}`,
    );
    for (const weekday of DISPATCH_WEEKDAYS) {
      await must(
        admin.from('tenant_member_availability_days').upsert(
          {
            tenant_id: workspace.tenantId,
            user_id: userId,
            weekday,
            starts_at: '06:00',
            ends_at: '21:00',
          },
          { onConflict: 'tenant_id,user_id,weekday' },
        ),
        `dispatch day ${member.email} ${weekday}`,
      );
    }
  }
}

async function seedVisits(admin, workspace, userIds) {
  const specs = workspace.visits ?? [
    {
      id: workspace.visitId,
      property: Object.keys(workspace.properties)[0],
      customer: Object.keys(workspace.customers)[0],
      assignee: null,
      hour: 13,
    },
  ];
  const ids = [];
  for (const spec of specs) {
    const window = todayVisitWindow(accounts.timeZone, spec.hour, spec.hour + 1);
    await must(
      admin.from('tenant_scheduled_visits').upsert(
        {
          id: spec.id,
          tenant_id: workspace.tenantId,
          customer_id: workspace.customers[spec.customer].id,
          property_id: workspace.properties[spec.property].id,
          title: spec.title ?? 'QA local stack visit',
          starts_at: window.startsAt,
          ends_at: window.endsAt,
          status: 'scheduled',
          visit_purpose: 'service',
        },
        { onConflict: 'id' },
      ),
      `visit ${spec.id}`,
    );
    if (spec.assignee) {
      const member = workspace[spec.assignee];
      const userId = userIds[member?.email];
      if (!userId) {
        throw new Error(`No seeded member for assignee ${spec.assignee} on ${workspace.slug}.`);
      }
      await must(
        admin
          .from('tenant_scheduled_visit_assignees')
          .upsert({ visit_id: spec.id, user_id: userId }, { onConflict: 'visit_id,user_id' }),
        `assignee ${spec.id}`,
      );
    }
    ids.push(spec.id);
  }
  return ids;
}

function zonedYmd(timeZone, date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday,
  };
}

function addCalendarDays(year, month, day, delta) {
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + delta);
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

function localWindow(timeZone, ymd, startHour, startMinute, endHour, endMinute) {
  return {
    startsAt: utcInstantForZonedCivilTime(
      timeZone,
      ymd.year,
      ymd.month,
      ymd.day,
      startHour,
      startMinute,
    ).toISOString(),
    endsAt: utcInstantForZonedCivilTime(
      timeZone,
      ymd.year,
      ymd.month,
      ymd.day,
      endHour,
      endMinute,
    ).toISOString(),
  };
}

async function seedInstantBookingReview(admin, workspace, userIds) {
  const ownerId = userIds[workspace.owner.email];
  if (!ownerId) throw new Error(`No seeded owner for ${workspace.slug}.`);
  const today = zonedYmd(accounts.timeZone, new Date());
  const day = addCalendarDays(today.year, today.month, today.day, 21);
  const approveWindow = localWindow(accounts.timeZone, day, 9, 0, 10, 0);
  const declineWindow = localWindow(accounts.timeZone, day, 11, 0, 12, 0);
  const shared = {
    tenant_id: workspace.tenantId,
    assignee_user_id: ownerId,
    frequency: 'one_time',
    duration_minutes: 60,
    price_cents: 12000,
    deposit_cents: 0,
    currency: 'usd',
    customer_id: workspace.customers.riley.id,
    property_id: workspace.properties.home.id,
    customer_email: workspace.customers.riley.email,
    authorization_state: 'none',
    deposit_refunded: false,
  };
  const approveId = '11111111-1111-4111-8111-111111111801';
  const declineId = '11111111-1111-4111-8111-111111111802';
  const declinedCaptureId = '11111111-1111-4111-8111-111111111803';
  const rows = [
    {
      ...shared,
      id: approveId,
      public_token: 'qalocalapprove',
      status: 'hold',
      review_status: 'pending_approval',
      customer_name: 'Pending Approve Example',
      title: 'Approve instant booking',
      starts_at: approveWindow.startsAt,
      ends_at: approveWindow.endsAt,
      hold_expires_at: approveWindow.startsAt,
      visit_id: null,
      size_mismatch: false,
    },
    {
      ...shared,
      id: declineId,
      public_token: 'qalocaldecline',
      status: 'hold',
      review_status: 'pending_approval',
      customer_name: 'Pending Decline Example',
      title: 'Decline instant booking',
      starts_at: declineWindow.startsAt,
      ends_at: declineWindow.endsAt,
      hold_expires_at: declineWindow.startsAt,
      visit_id: null,
      size_mismatch: false,
    },
    {
      ...shared,
      id: declinedCaptureId,
      public_token: 'qalocaldeclined',
      status: 'cancelled',
      review_status: 'declined',
      customer_name: 'Declined Capture Example',
      title: 'Declined instant booking',
      starts_at: approveWindow.startsAt,
      ends_at: approveWindow.endsAt,
      hold_expires_at: null,
      visit_id: '11111111-1111-4111-8111-111111111404',
      authorization_state: 'authorized',
      authorization_amount_cents: 12000,
      size_mismatch: true,
      size_mismatch_reasons: ['sqft_below_record'],
    },
  ];
  await must(
    admin.from('tenant_booking_slot_locks').delete().in('booking_id', [approveId, declineId]),
    'clear instant booking locks',
  );
  for (const row of rows) {
    await must(
      admin.from('tenant_instant_bookings').upsert(row, { onConflict: 'id' }),
      `instant booking ${row.public_token}`,
    );
  }
  await must(
    admin.from('tenant_booking_slot_locks').insert([
      {
        tenant_id: workspace.tenantId,
        assignee_user_id: ownerId,
        booking_id: approveId,
        starts_at: approveWindow.startsAt,
        ends_at: approveWindow.endsAt,
        expires_at: approveWindow.startsAt,
        buffer_minutes: 0,
      },
      {
        tenant_id: workspace.tenantId,
        assignee_user_id: ownerId,
        booking_id: declineId,
        starts_at: declineWindow.startsAt,
        ends_at: declineWindow.endsAt,
        expires_at: declineWindow.startsAt,
        buffer_minutes: 0,
      },
    ]),
    'instant booking locks',
  );
}

async function seedRecurringSeries(admin, workspace, userIds) {
  const series = workspace.recurring;
  if (!series) return [];
  const timeZone = accounts.timeZone;
  const today = zonedYmd(timeZone, new Date());
  const weekdayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  // The first editable visit is a future Monday, never today. Today's map and
  // dispatch counts stay on the other seeded visits.
  const daysUntilMonday = (8 - weekdayIndex[today.weekday]) % 7 || 7;
  const monday = addCalendarDays(today.year, today.month, today.day, daysUntilMonday);
  const past = addCalendarDays(monday.year, monday.month, monday.day, -14);
  const next = addCalendarDays(monday.year, monday.month, monday.day, 7);
  const later = addCalendarDays(monday.year, monday.month, monday.day, 14);
  const replaced = addCalendarDays(monday.year, monday.month, monday.day, 21);
  const movedDay = addCalendarDays(replaced.year, replaced.month, replaced.day, 2);
  const anchor = localWindow(timeZone, past, 18, 0, 19, 0);
  const customer = workspace.customers.riley;
  const property = workspace.properties.home;
  await must(
    admin.from('recurring_appointment_rules').upsert(
      {
        id: series.ruleId,
        tenant_id: workspace.tenantId,
        customer_id: customer.id,
        property_id: property.id,
        title: 'Weekly QA clean',
        rrule_definition: 'FREQ=WEEKLY;BYDAY=MO;INTERVAL=1',
        anchor_starts_at: anchor.startsAt,
        visit_duration_minutes: 60,
        horizon_days: 60,
        is_active: true,
        expected_amount_cents: 12000,
      },
      { onConflict: 'id' },
    ),
    'recurring rule',
  );

  const specs = [
    {
      id: series.pastVisitId,
      day: past,
      start: [18, 0],
      end: [19, 0],
      status: 'completed',
      title: 'Weekly QA past',
    },
    {
      id: series.thisVisitId,
      day: monday,
      start: [18, 0],
      end: [19, 0],
      status: 'scheduled',
      title: 'Weekly QA this',
    },
    {
      id: series.nextVisitId,
      day: next,
      start: [18, 0],
      end: [19, 0],
      status: 'scheduled',
      title: 'Weekly QA next',
    },
    {
      id: series.laterVisitId,
      day: later,
      start: [18, 0],
      end: [19, 0],
      status: 'scheduled',
      title: 'Weekly QA later',
    },
    {
      id: series.movedVisitId,
      day: movedDay,
      start: [13, 0],
      end: [15, 0],
      status: 'scheduled',
      title: 'Weekly QA moved',
    },
  ];
  const cleanerId = userIds[workspace.cleaner.email];
  if (!cleanerId) throw new Error('No seeded cleaner for the recurring series.');
  for (const spec of specs) {
    const window = localWindow(
      timeZone,
      spec.day,
      spec.start[0],
      spec.start[1],
      spec.end[0],
      spec.end[1],
    );
    await must(
      admin.from('tenant_scheduled_visits').upsert(
        {
          id: spec.id,
          tenant_id: workspace.tenantId,
          customer_id: customer.id,
          property_id: property.id,
          recurring_rule_id: series.ruleId,
          title: spec.title,
          starts_at: window.startsAt,
          ends_at: window.endsAt,
          status: spec.status,
          visit_purpose: 'service',
          expected_amount_cents: 12000,
          notes: 'Weekly QA series',
        },
        { onConflict: 'id' },
      ),
      `recurring visit ${spec.title}`,
    );
    await must(
      admin
        .from('tenant_scheduled_visit_assignees')
        .upsert({ visit_id: spec.id, user_id: cleanerId }, { onConflict: 'visit_id,user_id' }),
      `recurring assignee ${spec.title}`,
    );
  }
  const replacedWindow = localWindow(timeZone, replaced, 18, 0, 19, 0);
  await must(
    admin.from('recurring_appointment_occurrence_skips').upsert(
      {
        recurring_rule_id: series.ruleId,
        starts_at: replacedWindow.startsAt,
        visit_id: series.movedVisitId,
      },
      { onConflict: 'recurring_rule_id,starts_at' },
    ),
    'recurring moved skip',
  );
  return specs.map((spec) => spec.id);
}

function todayKey(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function seedRoutingExtras(admin, workspace, userIds) {
  const extras = workspace.routing;
  if (!extras) return;
  const day = todayKey(accounts.timeZone);
  for (const home of extras.homes ?? []) {
    const userId = userIds[workspace[home.member]?.email];
    if (!userId) throw new Error(`No member for home ${home.member} on ${workspace.slug}.`);
    await must(
      admin.from('tenant_member_scheduling_profiles').upsert(
        {
          tenant_id: workspace.tenantId,
          user_id: userId,
          home_address_line1: home.line1,
          home_city: home.city,
          home_state: home.state,
          home_postal_code: home.postal,
          home_latitude: home.latitude,
          home_longitude: home.longitude,
        },
        { onConflict: 'tenant_id,user_id' },
      ),
      `home ${home.line1}`,
    );
  }
  for (const row of extras.applied ?? []) {
    const userId = userIds[workspace[row.member]?.email];
    if (!userId) throw new Error(`No member for applied route ${row.member} on ${workspace.slug}.`);
    await must(
      admin.from('tenant_applied_route_days').upsert(
        {
          tenant_id: workspace.tenantId,
          service_date: day,
          user_id: userId,
          estimate_kind: row.kind,
          miles: row.miles,
          drive_seconds: row.kind === 'drive' ? row.driveSeconds : null,
          stop_count: row.stops,
          day_fingerprint: row.fingerprint,
        },
        { onConflict: 'tenant_id,service_date,user_id' },
      ),
      `applied route ${workspace.slug}`,
    );
  }
}

async function seedSmsConversation(admin, workspace) {
  const lane = workspace.customers.lane;
  if (!lane) throw new Error(`No Lane customer to seed texts for ${workspace.slug}.`);
  const contactPhone = '+15555550123';
  const tenantNumber = '+15555550100';
  const occurredAt = '2026-12-01T15:00:00.000Z';

  await must(
    admin.from('customer_identities').update({ phone: contactPhone }).eq('id', lane.identityId),
    `sms phone ${workspace.slug}`,
  );
  await must(
    admin
      .from('tenant_operational_settings')
      .update({ sms_inbound_e164: tenantNumber })
      .eq('tenant_id', workspace.tenantId),
    `sms number ${workspace.slug}`,
  );
  await must(
    admin.from('tenant_sms_conversations').upsert(
      {
        id: '33333333-3333-4333-8333-333333333801',
        tenant_id: workspace.tenantId,
        customer_id: lane.id,
        contact_phone_e164: contactPhone,
        tenant_number_e164: tenantNumber,
        unmatched: false,
        last_message_at: occurredAt,
        last_message_preview: 'Can you come Thursday?',
        unread_count: 1,
      },
      { onConflict: 'id' },
    ),
    `sms conversation ${workspace.slug}`,
  );
  await must(
    admin.from('tenant_sms_conversation_messages').upsert(
      {
        id: '33333333-3333-4333-8333-333333333802',
        tenant_id: workspace.tenantId,
        conversation_id: '33333333-3333-4333-8333-333333333801',
        direction: 'inbound',
        body: 'Can you come Thursday?',
        provider_message_id: 'local-stack-sms-inbound-lane',
        channel: 'sms',
        occurred_at: occurredAt,
      },
      { onConflict: 'id' },
    ),
    `sms inbound ${workspace.slug}`,
  );
  await must(
    admin.from('tenant_sms_messages').upsert(
      {
        id: '33333333-3333-4333-8333-333333333803',
        tenant_id: workspace.tenantId,
        to_phone_e164: contactPhone,
        body_preview: 'On our way Thursday.',
        segment_count: 1,
        purpose: 'visit_reminder',
        status: 'sent',
        provider_message_id: 'local-stack-sms-outbound-lane',
        delivery_status: 'delivered',
        channel: 'sms',
        created_at: '2026-12-01T14:00:00.000Z',
      },
      { onConflict: 'id' },
    ),
    `sms outbound ${workspace.slug}`,
  );

  const sharedPhone = '+15555550140';
  const shared = [
    {
      identityId: '33333333-3333-4333-8333-333333333111',
      customerId: '33333333-3333-4333-8333-333333333211',
      firstName: 'Ada',
      lastName: 'Share',
      email: 'ada.share.pro@example.test',
    },
    {
      identityId: '33333333-3333-4333-8333-333333333112',
      customerId: '33333333-3333-4333-8333-333333333212',
      firstName: 'Bea',
      lastName: 'Share',
      email: 'bea.share.pro@example.test',
    },
  ];
  for (const person of shared) {
    await must(
      admin.from('customer_identities').upsert(
        {
          id: person.identityId,
          email: person.email,
          first_name: person.firstName,
          last_name: person.lastName,
          full_name: `${person.firstName} ${person.lastName}`,
          phone: sharedPhone,
        },
        { onConflict: 'id' },
      ),
      `shared identity ${person.email}`,
    );
    await must(
      admin.from('customers').upsert(
        {
          id: person.customerId,
          tenant_id: workspace.tenantId,
          customer_identity_id: person.identityId,
          status: 'active',
        },
        { onConflict: 'id' },
      ),
      `shared customer ${person.email}`,
    );
    await must(
      admin.from('customer_tenant_links').upsert(
        {
          customer_identity_id: person.identityId,
          tenant_id: workspace.tenantId,
          customer_id: person.customerId,
          is_primary: true,
        },
        { onConflict: 'customer_identity_id,tenant_id' },
      ),
      `shared link ${person.email}`,
    );
  }
  await must(
    admin.from('tenant_sms_conversations').upsert(
      {
        id: '33333333-3333-4333-8333-333333333804',
        tenant_id: workspace.tenantId,
        customer_id: null,
        customer_link: null,
        contact_phone_e164: sharedPhone,
        tenant_number_e164: tenantNumber,
        unmatched: true,
        last_message_at: '2026-12-01T14:30:00.000Z',
        last_message_preview: 'Which account is this?',
        unread_count: 0,
      },
      { onConflict: 'id' },
    ),
    `ambiguous sms conversation ${workspace.slug}`,
  );
  await must(
    admin.from('tenant_sms_conversation_messages').upsert(
      {
        id: '33333333-3333-4333-8333-333333333805',
        tenant_id: workspace.tenantId,
        conversation_id: '33333333-3333-4333-8333-333333333804',
        direction: 'inbound',
        body: 'Which account is this?',
        provider_message_id: 'local-stack-sms-inbound-shared',
        channel: 'sms',
        occurred_at: '2026-12-01T14:30:00.000Z',
      },
      { onConflict: 'id' },
    ),
    `ambiguous sms inbound ${workspace.slug}`,
  );
}

export async function seedLocalStack(env = process.env) {
  assertLocalStackEnv(env);
  const url = env.NEXT_PUBLIC_SUPABASE_URL.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is empty.');
  }

  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  await ensureUser(admin, accounts.platformAdmin, null);
  await ensureUser(admin, accounts.salesRepA, null);
  await ensureUser(admin, accounts.salesRepB, null);

  const residentialUsers = await seedTenant(admin, accounts.residential, [
    accounts.residential.owner,
    accounts.residential.admin,
    accounts.residential.cleaner,
    accounts.residential.portalUser,
  ]);
  await seedCustomers(
    admin,
    accounts.residential,
    residentialUsers[accounts.residential.portalUser.email],
  );
  const residentialVisitIds = await seedVisits(admin, accounts.residential, residentialUsers);
  await seedInstantBookingReview(admin, accounts.residential, residentialUsers);
  residentialVisitIds.push(
    ...(await seedRecurringSeries(admin, accounts.residential, residentialUsers)),
  );
  await seedDispatchHours(admin, accounts.residential, residentialUsers, [
    accounts.residential.owner,
    accounts.residential.admin,
    accounts.residential.cleaner,
  ]);

  const commercialUsers = await seedTenant(admin, accounts.commercial, [accounts.commercial.owner]);
  await seedCustomers(admin, accounts.commercial, null);
  const commercialVisitIds = await seedVisits(admin, accounts.commercial, commercialUsers);
  await seedRoutingExtras(admin, accounts.commercial, commercialUsers);

  const proUsers = await seedTenant(admin, accounts.pro, [
    accounts.pro.owner,
    accounts.pro.cleaner,
  ]);
  await seedCustomers(admin, accounts.pro, null);
  const proVisitIds = await seedVisits(admin, accounts.pro, proUsers);
  await seedDispatchHours(admin, accounts.pro, proUsers, [
    accounts.pro.owner,
    accounts.pro.cleaner,
  ]);
  await seedRoutingExtras(admin, accounts.pro, proUsers);
  await seedSmsConversation(admin, accounts.pro);

  const trialUsers = await seedTenant(admin, accounts.trial, [
    accounts.trial.owner,
    accounts.trial.cleaner,
  ]);
  await seedCustomers(admin, accounts.trial, null);
  const trialVisitIds = await seedVisits(admin, accounts.trial, trialUsers);
  await seedDispatchHours(admin, accounts.trial, trialUsers, [
    accounts.trial.owner,
    accounts.trial.cleaner,
  ]);

  const pastDueUsers = await seedTenant(admin, accounts.pastDue, [
    accounts.pastDue.owner,
    accounts.pastDue.cleaner,
  ]);
  await seedCustomers(admin, accounts.pastDue, null);
  const pastDueVisitIds = await seedVisits(admin, accounts.pastDue, pastDueUsers);
  await seedDispatchHours(admin, accounts.pastDue, pastDueUsers, [
    accounts.pastDue.owner,
    accounts.pastDue.cleaner,
  ]);
  await seedRoutingExtras(admin, accounts.pastDue, pastDueUsers);

  const pausedUsers = await seedTenant(admin, accounts.paused, [
    accounts.paused.owner,
    accounts.paused.cleaner,
  ]);
  await seedCustomers(admin, accounts.paused, null);
  const pausedVisitIds = await seedVisits(admin, accounts.paused, pausedUsers);
  await seedDispatchHours(admin, accounts.paused, pausedUsers, [
    accounts.paused.owner,
    accounts.paused.cleaner,
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const expectedIds = [
    ...residentialVisitIds,
    ...commercialVisitIds,
    ...proVisitIds,
    ...trialVisitIds,
    ...pastDueVisitIds,
    ...pausedVisitIds,
  ];
  const visits = await must(
    admin.from('tenant_scheduled_visits').select('id, starts_at, tenant_id').in('id', expectedIds),
    'read visits',
  );
  if (visits.length !== expectedIds.length) {
    throw new Error(`Expected ${expectedIds.length} QA visits, found ${visits.length}.`);
  }
  await seedSalesCommissions(admin);

  console.log(
    `local-stack seed ok tenants=6 visits=${visits.length} day=${today} emails=@example.test`,
  );
}

async function seedSalesCommissions(admin) {
  const now = new Date();
  const payable = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;

  async function ensureLead(row) {
    const existing = await admin
      .from('platform_sales_leads')
      .select('id')
      .eq('email_normalized', row.email_normalized)
      .maybeSingle();
    if (existing.error) fail(existing.error, `lead ${row.business_name}`);
    if (existing.data?.id) return existing.data;
    return must(
      admin.from('platform_sales_leads').insert(row).select('id').maybeSingle(),
      `lead ${row.business_name}`,
    );
  }

  const leadA = await ensureLead({
    business_name: 'Alpha Commission Co',
    email: 'alpha.commission@example.test',
    email_normalized: 'alpha.commission@example.test',
    stage: 'won',
    assigned_to_user_id: accounts.salesRepA.userId,
    tenant_id: accounts.residential.tenantId,
  });
  const leadB = await ensureLead({
    business_name: 'Beta Commission Co',
    email: 'beta.commission@example.test',
    email_normalized: 'beta.commission@example.test',
    stage: 'won',
    assigned_to_user_id: accounts.salesRepB.userId,
    tenant_id: accounts.commercial.tenantId,
  });

  const attrA = await must(
    admin
      .from('platform_commission_attributions')
      .upsert(
        {
          tenant_id: accounts.residential.tenantId,
          lead_id: leadA.id,
          rep_user_id: accounts.salesRepA.userId,
          lock_reason: 'won',
          plan: 'business',
          first_paid_at: now.toISOString(),
        },
        { onConflict: 'tenant_id' },
      )
      .select('id')
      .maybeSingle(),
    'commission attribution A',
  );
  const attrB = await must(
    admin
      .from('platform_commission_attributions')
      .upsert(
        {
          tenant_id: accounts.commercial.tenantId,
          lead_id: leadB.id,
          rep_user_id: accounts.salesRepB.userId,
          lock_reason: 'won',
          plan: 'business',
          first_paid_at: now.toISOString(),
        },
        { onConflict: 'tenant_id' },
      )
      .select('id')
      .maybeSingle(),
    'commission attribution B',
  );

  const stmtA = await must(
    admin
      .from('platform_commission_statements')
      .upsert(
        {
          rep_user_id: accounts.salesRepA.userId,
          period_year: year,
          period_month: month,
          status: 'owed',
          total_cents: 3225,
        },
        { onConflict: 'rep_user_id,period_year,period_month' },
      )
      .select('id')
      .maybeSingle(),
    'commission statement A',
  );
  const stmtB = await must(
    admin
      .from('platform_commission_statements')
      .upsert(
        {
          rep_user_id: accounts.salesRepB.userId,
          period_year: year,
          period_month: month,
          status: 'owed',
          total_cents: 3225,
        },
        { onConflict: 'rep_user_id,period_year,period_month' },
      )
      .select('id')
      .maybeSingle(),
    'commission statement B',
  );

  await must(
    admin.from('platform_commission_ledger').upsert(
      {
        attribution_id: attrA.id,
        statement_id: stmtA.id,
        rep_user_id: accounts.salesRepA.userId,
        kind: 'year_one',
        unique_key: 'year_one:seed:a',
        amount_cents: 3225,
        rate_bps: 2500,
        basis_cents: 12900,
        company_name: 'Alpha Commission Co',
        earned_at: now.toISOString(),
        payable_at: payable,
      },
      { onConflict: 'unique_key' },
    ),
    'commission ledger A',
  );
  await must(
    admin.from('platform_commission_ledger').upsert(
      {
        attribution_id: attrB.id,
        statement_id: stmtB.id,
        rep_user_id: accounts.salesRepB.userId,
        kind: 'year_one',
        unique_key: 'year_one:seed:b',
        amount_cents: 3225,
        rate_bps: 2500,
        basis_cents: 12900,
        company_name: 'Beta Commission Co',
        earned_at: now.toISOString(),
        payable_at: payable,
      },
      { onConflict: 'unique_key' },
    ),
    'commission ledger B',
  );
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry.endsWith(`${path.sep}seed.mjs`)) {
  seedLocalStack().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Seed failed.');
    process.exit(1);
  });
}
