import { handleTenantApiWrite } from '@/lib/integrations/tenantApiWriteRoute';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleTenantApiWrite(request, 'cancel_visit', id);
}
