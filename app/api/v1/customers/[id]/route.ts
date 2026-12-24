import { handleTenantApiWrite } from '@/lib/integrations/tenantApiWriteRoute';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleTenantApiWrite(request, 'update_customer', id);
}
