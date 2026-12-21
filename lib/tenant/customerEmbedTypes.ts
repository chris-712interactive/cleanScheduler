import type { Tables } from '@/lib/supabase/database.types';

/** Row shape for `customers` + embedded `customer_identities` (list projection). */
export type CustomerListEmbedRow = Pick<Tables<'customers'>, 'id' | 'status' | 'created_at'> & {
  customer_identities: Pick<
    Tables<'customer_identities'>,
    'email' | 'first_name' | 'last_name' | 'full_name' | 'phone'
  > | null;
};

type ProfilePick = Pick<
  Tables<'tenant_customer_profiles'>,
  | 'company_name'
  | 'preferred_contact_method'
  | 'preferred_payment_method'
  | 'internal_notes'
  | 'field_notes'
  | 'marketing_email_opt_in'
  | 'review_requests_opt_out'
  | 'instant_booking_allowed'
>;

type PropertyPick = Pick<
  Tables<'tenant_customer_properties'>,
  | 'id'
  | 'label'
  | 'property_kind'
  | 'address_line1'
  | 'address_line2'
  | 'city'
  | 'state'
  | 'postal_code'
  | 'site_notes'
  | 'community_name'
  | 'building_name'
  | 'is_primary'
  | 'service_zone_id'
  | 'required_crew_size'
  | 'latitude'
  | 'longitude'
  | 'geocode_reason'
  | 'geocode_accuracy'
  | 'consultation_requested_at'
>;

/** Row shape for `customers` + profile + service locations (detail projection). */
export type CustomerDetailEmbedRow = Pick<Tables<'customers'>, 'id' | 'status' | 'created_at'> & {
  customer_identities: Pick<
    Tables<'customer_identities'>,
    'id' | 'email' | 'first_name' | 'last_name' | 'full_name' | 'phone' | 'auth_user_id'
  > | null;
  tenant_customer_profiles: ProfilePick | null;
  tenant_customer_properties: PropertyPick[] | null;
};
