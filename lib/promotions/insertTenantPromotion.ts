import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { ParsedPromotionForm } from '@/lib/promotions/promotionForm';

type Admin = SupabaseClient<Database>;
type ParsedPromotion = Extract<ParsedPromotionForm, { ok: true }>;

export type InsertTenantPromotionResult = { ok: true; id: string } | { ok: false; error: string };

export async function insertTenantPromotion(
  admin: Admin,
  tenantId: string,
  parsed: ParsedPromotion,
): Promise<InsertTenantPromotionResult> {
  const { data, error } = await admin
    .from('tenant_promotions')
    .insert({
      tenant_id: tenantId,
      name: parsed.name,
      code: parsed.code,
      promotion_type: parsed.promotion_type,
      promotion_value: parsed.promotion_value,
      usage_type: parsed.usage_type,
      max_redemptions: parsed.max_redemptions,
      max_redemptions_per_customer: parsed.max_redemptions_per_customer,
      min_purchase_cents: parsed.min_purchase_cents,
      valid_from: parsed.valid_from,
      valid_until: parsed.valid_until,
      is_active: parsed.is_active,
    })
    .select('id')
    .single();

  if (error) {
    if (error.message.includes('tenant_promotions_tenant_code_uidx')) {
      return { ok: false, error: 'That promo code already exists in this workspace.' };
    }
    return { ok: false, error: error.message };
  }

  if (!data?.id) {
    return { ok: false, error: 'Could not create that promotion.' };
  }

  return { ok: true, id: data.id };
}
