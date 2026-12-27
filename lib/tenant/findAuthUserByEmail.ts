import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

const PAGE_SIZE = 200;
const MAX_PAGES = 50;

/** Walk Auth admin pages until the email matches or the directory ends. */
export async function findAuthUserByEmail(
  admin: SupabaseClient<Database>,
  email: string,
): Promise<{ user: User | null; error: string | null }> {
  const needle = email.trim().toLowerCase();
  if (!needle) return { user: null, error: null };

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PAGE_SIZE });
    if (error) return { user: null, error: error.message };
    const users = data?.users ?? [];
    const match = users.find((user) => (user.email ?? '').trim().toLowerCase() === needle);
    if (match) return { user: match, error: null };
    if (users.length < PAGE_SIZE) return { user: null, error: null };
  }

  return { user: null, error: null };
}
