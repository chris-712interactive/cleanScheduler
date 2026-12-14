import { intuitAccountingRequest } from '@/lib/quickbooks/http';
import type { QuickBooksEnvironment } from '@/lib/quickbooks/config';

export type QuickBooksServiceItem = { id: string; name: string };

type FetchLike = typeof fetch;

export async function listQuickBooksServiceItems(input: {
  environment: QuickBooksEnvironment;
  realmId: string;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<QuickBooksServiceItem[]> {
  const query = "select Id, Name from Item where Type = 'Service' maxresults 100";
  const response = await intuitAccountingRequest({
    environment: input.environment,
    realmId: input.realmId,
    accessToken: input.accessToken,
    method: 'GET',
    path: `query?query=${encodeURIComponent(query)}`,
    operation: 'list-items',
    fetchImpl: input.fetchImpl,
  });
  if (response.status >= 400) {
    throw new Error('QuickBooks items could not be loaded.');
  }
  const rows = (response.json as { QueryResponse?: { Item?: unknown } } | null)?.QueryResponse
    ?.Item;
  const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
  return list.flatMap((row) => {
    const item = row as { Id?: unknown; Name?: unknown };
    if (
      (typeof item.Id !== 'string' && typeof item.Id !== 'number') ||
      typeof item.Name !== 'string'
    ) {
      return [];
    }
    const name = item.Name.trim();
    if (!name) return [];
    return [{ id: String(item.Id), name }];
  });
}

export async function readQuickBooksCompanyName(input: {
  environment: QuickBooksEnvironment;
  realmId: string;
  accessToken: string;
  fetchImpl?: FetchLike;
}): Promise<string | null> {
  const response = await intuitAccountingRequest({
    environment: input.environment,
    realmId: input.realmId,
    accessToken: input.accessToken,
    method: 'GET',
    path: `companyinfo/${encodeURIComponent(input.realmId)}`,
    operation: 'company-info',
    fetchImpl: input.fetchImpl,
  });
  if (response.status >= 400) return null;
  const name = (response.json as { CompanyInfo?: { CompanyName?: unknown } } | null)?.CompanyInfo
    ?.CompanyName;
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 200) : null;
}
