import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/auth/session';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { isFieldEmployeeRole } from '@/lib/tenant/fieldEmployeeAccess';
import type { TenantRole } from '@/lib/auth/types';
import { getPortalContext } from '@/lib/portal';
import { createTenantPortalDbClient } from '@/lib/supabase/server';
import { visitTouchesCalendarDayInTimeZone } from '@/lib/datetime/tenantCalendarDay';
import { describeDayMapVisit } from '@/lib/schedule/dayMap';
import { loadDayMapRows } from '@/lib/schedule/loadDayMap';
import {
  driveGapLabel,
  gapsBetweenBookedVisits,
  selectDayBookVisits,
} from '@/lib/schedule/dayBookGaps';
import { driveSecondsForOrderedStops } from '@/lib/routing/orderedStopDriveLegs';
import { formatVisitTime } from '@/lib/datetime/formatInTimeZone';
import { isCalendarDateKey } from '@/lib/tenant/scheduleDateRange';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const { tenantSlug } = await getPortalContext();
  if (!tenantSlug) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const membership = await requireTenantPortalAccess(tenantSlug, '/schedule', {
    skipFieldEmployeeRouteEnforcement: true,
  });
  const auth = await getAuthContext();
  const currentUserId = auth?.user.id ?? '';
  const isFieldEmployee = isFieldEmployeeRole(membership.role as TenantRole);

  const url = new URL(request.url);
  const dateKey = (url.searchParams.get('date') ?? '').trim();
  if (!isCalendarDateKey(dateKey)) {
    return NextResponse.json({ error: 'A calendar date is required.' }, { status: 400 });
  }

  const requestedCrew = url.searchParams
    .getAll('crew')
    .map((id) => id.trim())
    .filter((id) => UUID_RE.test(id));
  const crewUserIds = isFieldEmployee ? [currentUserId].filter(Boolean) : requestedCrew;
  const excludeVisitId = (url.searchParams.get('exclude') ?? '').trim();

  const supabase = createTenantPortalDbClient();
  try {
    const [tenantResult, loaded] = await Promise.all([
      supabase.from('tenants').select('timezone').eq('id', membership.tenantId).maybeSingle(),
      loadDayMapRows({
        supabase,
        tenantId: membership.tenantId,
        dateKey,
      }),
    ]);
    if (tenantResult.error) throw new Error(tenantResult.error.message);
    const timeZone = tenantResult.data?.timezone ?? 'America/New_York';
    const inputs = loaded.rows
      .filter((row) => row.tenant_id === membership.tenantId)
      .filter((row) =>
        visitTouchesCalendarDayInTimeZone(
          { starts_at: row.starts_at, ends_at: row.ends_at },
          dateKey,
          timeZone,
        ),
      )
      .map((row) => {
        const described = describeDayMapVisit(row, membership.tenantId);
        const title = row.title.trim();
        const label =
          title && title !== described.customerName
            ? `${described.customerName} · ${title}`
            : described.customerName;
        return {
          id: row.id,
          label,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          status: row.status,
          assigneeUserIds: described.assigneeUserIds,
          point: described.point
            ? { lat: described.point.latitude, lng: described.point.longitude }
            : null,
        };
      });

    const booked = selectDayBookVisits(inputs, {
      crewUserIds,
      excludeVisitId: UUID_RE.test(excludeVisitId) ? excludeVisitId : null,
    });
    const byId = new Map(inputs.map((visit) => [visit.id, visit]));
    const driveSeconds = await driveSecondsForOrderedStops(
      booked.map((visit) => ({
        id: visit.id,
        point: byId.get(visit.id)?.point ?? null,
      })),
    );
    const gaps = gapsBetweenBookedVisits(
      booked.map((visit) => visit.id),
      driveSeconds,
    );

    return NextResponse.json({
      dateKey,
      visits: booked.map((visit) => ({
        id: visit.id,
        label: visit.label,
        timeLabel: `${formatVisitTime(visit.startsAt, timeZone)} – ${formatVisitTime(visit.endsAt, timeZone)}`,
      })),
      gaps: gaps.map((gap) => ({
        fromId: gap.fromId,
        toId: gap.toId,
        driveSeconds: gap.driveSeconds,
        label: driveGapLabel(gap.driveSeconds),
      })),
    });
  } catch (error) {
    console.error(
      '[schedule] day book failed:',
      error instanceof Error ? error.message : 'unknown',
    );
    return NextResponse.json({ error: 'Could not load this day.' }, { status: 500 });
  }
}
