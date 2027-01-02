import { requireCommissionViewer } from '@/lib/commissions/actions';
import { commissionStatementCsv, loadCommissionStatementDetail } from '@/lib/commissions/queries';
import { createAdminClient } from '@/lib/supabase/server';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const viewer = await requireCommissionViewer(`/commissions/${id}/export`);
  const detail = await loadCommissionStatementDetail(createAdminClient(), id, {
    viewerUserId: viewer.repUserId,
    isAdmin: viewer.isAdmin,
  });
  if (!detail) {
    return new Response('Not found', { status: 404 });
  }
  const csv = commissionStatementCsv(detail.statement, detail.lines);
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="commission-${detail.statement.period_year}-${String(detail.statement.period_month).padStart(2, '0')}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
