/**
 * Phone and free-text note columns encrypted by the app before PostgREST writes.
 * Addresses are intentionally absent.
 */

export type EncryptedColumnKind = 'phone' | 'note';

export type EncryptedColumn = {
  column: string;
  kind: EncryptedColumnKind;
  /** Keyed hash column used for equality lookup. Phone columns that are matched in queries. */
  hashColumn?: string;
};

export const ENCRYPTED_TABLE_COLUMNS: Record<string, readonly EncryptedColumn[]> = {
  customer_identities: [{ column: 'phone', kind: 'phone', hashColumn: 'phone_lookup_hash' }],
  tenants: [{ column: 'business_phone', kind: 'phone' }],
  tenant_onboarding_profiles: [
    { column: 'company_phone', kind: 'phone' },
    { column: 'owner_phone', kind: 'phone' },
  ],
  tenant_customer_profiles: [
    { column: 'internal_notes', kind: 'note' },
    { column: 'field_notes', kind: 'note' },
  ],
  tenant_customer_properties: [{ column: 'site_notes', kind: 'note' }],
  tenant_quotes: [
    { column: 'notes', kind: 'note' },
    { column: 'internal_notes', kind: 'note' },
  ],
  tenant_scheduled_visits: [
    { column: 'notes', kind: 'note' },
    { column: 'imported_cleaner_value', kind: 'note' },
  ],
  recurring_appointment_rules: [
    { column: 'import_notes', kind: 'note' },
    { column: 'imported_cleaner_value', kind: 'note' },
  ],
  tenant_invoices: [{ column: 'notes', kind: 'note' }],
  tenant_invoice_payments: [{ column: 'notes', kind: 'note' }],
  tenant_marketing_leads: [{ column: 'phone', kind: 'phone' }],
  tenant_marketing_site_settings: [{ column: 'contact_phone', kind: 'phone' }],
  tenant_hiring_applications: [
    { column: 'phone_e164', kind: 'phone', hashColumn: 'phone_lookup_hash' },
    { column: 'applicant_note', kind: 'note' },
  ],
  tenant_sms_conversations: [
    { column: 'contact_phone_e164', kind: 'phone', hashColumn: 'contact_phone_lookup_hash' },
  ],
  tenant_sms_opt_outs: [{ column: 'phone_e164', kind: 'phone', hashColumn: 'phone_lookup_hash' }],
  tenant_sms_messages: [
    { column: 'to_phone_e164', kind: 'phone', hashColumn: 'to_phone_lookup_hash' },
  ],
  tenant_instant_bookings: [{ column: 'customer_phone', kind: 'phone' }],
  tenant_imported_employees: [{ column: 'phone', kind: 'phone', hashColumn: 'phone_lookup_hash' }],
  tenant_visit_quality_events: [{ column: 'note', kind: 'note' }],
  tenant_mileage_days: [{ column: 'note', kind: 'note' }],
  tenant_customer_wallet_transactions: [{ column: 'note', kind: 'note' }],
  tenant_member_time_off: [
    { column: 'request_note', kind: 'note' },
    { column: 'review_note', kind: 'note' },
  ],
  tenant_member_availability_change_requests: [{ column: 'review_note', kind: 'note' }],
  visit_reschedule_requests: [
    { column: 'customer_note', kind: 'note' },
    { column: 'tenant_response_note', kind: 'note' },
  ],
  platform_outreach_recipients: [
    { column: 'phone', kind: 'phone' },
    { column: 'notes', kind: 'note' },
    { column: 'response_notes', kind: 'note' },
  ],
  platform_outreach_campaigns: [{ column: 'signature_phone', kind: 'phone' }],
  platform_sales_leads: [
    { column: 'phone', kind: 'phone' },
    { column: 'notes', kind: 'note' },
  ],
  platform_seo_task_completions: [{ column: 'notes', kind: 'note' }],
  platform_fraud_signals: [{ column: 'review_note', kind: 'note' }],
  launch_program_applications: [{ column: 'phone', kind: 'phone' }],
  launch_program_scores: [{ column: 'notes', kind: 'note' }],
  launch_program_checkins: [{ column: 'notes', kind: 'note' }],
};

const COLUMN_INDEX = new Map<string, EncryptedColumn>();
for (const [table, columns] of Object.entries(ENCRYPTED_TABLE_COLUMNS)) {
  for (const column of columns) {
    COLUMN_INDEX.set(`${table}.${column.column}`, column);
  }
}

export function encryptedColumn(table: string, column: string): EncryptedColumn | undefined {
  return COLUMN_INDEX.get(`${table}.${column}`);
}

export function encryptedColumnsForTable(table: string): readonly EncryptedColumn[] {
  return ENCRYPTED_TABLE_COLUMNS[table] ?? [];
}

/** RPC arguments that carry a phone or note written into an encrypted column. */
export const ENCRYPTED_RPC_ARGS: Record<
  string,
  readonly { arg: string; table: string; column: string }[]
> = {
  tenant_quote_create_with_line_items: [
    { arg: 'p_notes', table: 'tenant_quotes', column: 'notes' },
    { arg: 'p_internal_notes', table: 'tenant_quotes', column: 'internal_notes' },
  ],
  tenant_quote_save_with_line_items: [
    { arg: 'p_notes', table: 'tenant_quotes', column: 'notes' },
    { arg: 'p_internal_notes', table: 'tenant_quotes', column: 'internal_notes' },
  ],
  hold_instant_booking: [
    { arg: 'p_customer_phone', table: 'tenant_instant_bookings', column: 'customer_phone' },
  ],
};
