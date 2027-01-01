import { NextResponse } from 'next/server';
import { createAdminClient, createTenantPortalDbClient } from '@/lib/supabase/server';
import { getPortalContext } from '@/lib/portal';
import { requireTenantPortalAccess } from '@/lib/auth/tenantAccess';
import { resolveTenantPlanTier } from '@/lib/billing/entitlements';
import { assertReportExportRateLimit } from '@/lib/reports/assertReportExportRateLimit';
import {
  parseReportDateRange,
  formatReportDateRangeLabel,
} from '@/lib/reports/parseReportDateRange';
import { isReportEnabled, isReportSlug, REPORT_CATALOG_BY_SLUG } from '@/lib/reports/reportCatalog';
import { getOrRunTenantReport } from '@/lib/reports/reportRunCache';
import { getCachedOrRenderReportPdf } from '@/lib/reports/reportPdfCache';
import { isImplementedReportSlug } from '@/lib/reports/runReport';
import { canExportReports } from '@/lib/tenant/reportPermissions';
import { resolveMembershipPermissions } from '@/lib/tenant/resolveMembershipPermissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const rateLimited = assertReportExportRateLimit(request);
    if (rateLimited) return rateLimited;

    const { tenantSlug } = await getPortalContext();
    if (!tenantSlug) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const membership = await requireTenantPortalAccess(tenantSlug, '/reports');
    const permissions = await resolveMembershipPermissions(createAdminClient(), membership);
    if (!canExportReports(membership.role, permissions)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const url = new URL(request.url);
    const slugRaw = url.searchParams.get('slug') ?? '';
    if (!isReportSlug(slugRaw) || !isImplementedReportSlug(slugRaw)) {
      return NextResponse.json({ error: 'Invalid report' }, { status: 400 });
    }

    const admin = createAdminClient();
    const tier = await resolveTenantPlanTier(admin, membership.tenantId);
    if (!isReportEnabled(tier, slugRaw)) {
      return NextResponse.json({ error: 'Upgrade required' }, { status: 403 });
    }

    const range = parseReportDateRange(
      url.searchParams.get('from') ?? undefined,
      url.searchParams.get('to') ?? undefined,
    );

    const supabase = createTenantPortalDbClient();
    const { result, runId, pdfStoragePath } = await getOrRunTenantReport(supabase, admin, {
      tenantId: membership.tenantId,
      slug: slugRaw,
      fromIso: range.fromIso,
      toIso: range.toIso,
      fromInput: range.fromInput,
      toInput: range.toInput,
      userId: null,
    });

    if (result.kind === 'pro-placeholder') {
      return NextResponse.json({ error: 'Nothing to export' }, { status: 400 });
    }

    const entry = REPORT_CATALOG_BY_SLUG[slugRaw];
    const pdf = await getCachedOrRenderReportPdf(admin, {
      tenantId: membership.tenantId,
      runId,
      pdfStoragePath,
      title: entry.title,
      dateRangeLabel: formatReportDateRangeLabel(range.fromInput, range.toInput),
      result,
    });

    const filename = `${slugRaw}-${range.fromInput || 'start'}-${range.toInput || 'end'}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('[reports] pdf export failed', error);
    return NextResponse.json({ error: 'Could not export this report.' }, { status: 500 });
  }
}
