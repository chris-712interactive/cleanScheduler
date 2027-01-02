import { requireCommissionViewer } from '@/lib/commissions/actions';
import {
  commissionStatementCsv,
  listCommissionStatements,
  loadCommissionStatementDetail,
} from '@/lib/commissions/queries';
import { createAdminClient } from '@/lib/supabase/server';

export async function GET() {
  const viewer = await requireCommissionViewer('/commissions/export');
  const admin = createAdminClient();
  const statements = await listCommissionStatements(admin, {
    isAdmin: viewer.isAdmin,
    repUserId: viewer.isAdmin ? null : viewer.repUserId,
  });
  const chunks: string[] = [];
  for (const statement of statements) {
    const detail = await loadCommissionStatementDetail(admin, statement.id, {
      viewerUserId: viewer.repUserId,
      isAdmin: viewer.isAdmin,
    });
    if (!detail) continue;
    chunks.push(commissionStatementCsv(detail.statement, detail.lines));
  }
  const csv =
    chunks.join('\n\n') || 'Company,Date,Payment,Rate,Commission,Type,Reason,Statement status';
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="commissions.csv"',
      'Cache-Control': 'no-store',
    },
  });
}
