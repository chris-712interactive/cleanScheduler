/**
 * Supabase client for the browser bundle (client components, hooks).
 *
 * Reads the public anon key only - never wire the service-role key into a
 * client component. RLS will enforce tenant isolation on every query.
 *
 * This client is not wrapped with column encryption. `COLUMN_ENCRYPTION_KEY`
 * stays on the server. Browser callers use Auth and realtime only; they do
 * not select or write encrypted phone or note columns.
 */
import { createBrowserClient } from '@supabase/ssr';
import { publicEnv } from '@/lib/env';
import type { Database } from './database.types';

export function createClient() {
  return createBrowserClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}
