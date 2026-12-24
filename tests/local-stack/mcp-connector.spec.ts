import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { ensureTenantQuotePipelineStages } from '../../lib/tenant/quotePipelineStages';
import accounts from '../../scripts/local-stack/qa-accounts.json';

const password = accounts.password;
const apex = 'http://lvh.me:3000';
const residentialOrigin = `http://${accounts.residential.slug}.lvh.me:3000`;
const httpsCallback = 'https://www.cursor.com/agents/mcp/oauth/callback';
const registeredRedirects = [
  'cursor://anysphere.cursor-mcp/oauth/callback',
  httpsCallback,
  'http://localhost:8787/callback',
];

function verifierPair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function parseMcpBody(text: string): {
  result?: { content?: { text?: string }[]; tools?: { name: string }[] };
  error?: { message?: string };
} {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(trimmed) as never;
  const data = trimmed
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter(Boolean);
  const last = data.at(-1);
  if (!last) throw new Error(trimmed.slice(0, 300));
  return JSON.parse(last) as never;
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/sign-in`);
  await expect(page.getByRole('heading', { name: /sign in to clean scheduler/i })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });
}

async function registerClient(name: string, scope = 'mcp:read'): Promise<string> {
  const response = await fetch(`${apex}/api/mcp/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: registeredRedirects,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope,
    }),
  });
  const body = (await response.json()) as {
    client_id?: string;
    redirect_uris?: string[];
    error?: string;
  };
  expect(response.status, JSON.stringify(body)).toBe(201);
  expect(body.redirect_uris).toEqual(registeredRedirects);
  if (!body.client_id) throw new Error('missing client_id');
  return body.client_id;
}

async function authorize(
  page: Page,
  email: string,
  clientId: string,
  challenge: string,
  options?: { scope?: string; allowWrite?: boolean },
): Promise<string> {
  const state = randomBytes(8).toString('hex');
  const url = new URL(`${apex}/mcp/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', httpsCallback);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  url.searchParams.set('scope', options?.scope ?? 'mcp:read');
  url.searchParams.set('resource', `${apex}/api/mcp`);
  await page.route('https://www.cursor.com/agents/mcp/oauth/callback*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>oauth callback</title>',
    });
  });
  await page.goto(url.toString());
  const signInHeading = page.getByRole('heading', { name: /sign in to clean scheduler/i });
  const consentHeading = page.getByRole('heading', { name: 'Connect an AI app' });
  await expect(signInHeading.or(consentHeading)).toBeVisible({ timeout: 30_000 });
  if (await signInHeading.isVisible()) {
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  }
  await expect(consentHeading).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('www.cursor.com', { exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/\/sign-in/);
  if (options?.scope?.includes('mcp:write')) {
    const allowChanges = page.getByRole('checkbox', { name: /Allow changes/i });
    await expect(allowChanges).toBeVisible();
    if (options.allowWrite) await allowChanges.check();
    await page.getByRole('button', { name: 'Allow access' }).click();
  } else {
    await page.getByRole('button', { name: 'Allow read access' }).click();
  }
  await page.waitForURL(
    (url) => url.hostname === 'www.cursor.com' && url.pathname === '/agents/mcp/oauth/callback',
    { timeout: 30_000 },
  );
  const landed = new URL(page.url());
  expect(landed.searchParams.get('state')).toBe(state);
  const code = landed.searchParams.get('code');
  if (!code) throw new Error(`missing code at ${page.url()}`);
  return code;
}

async function exchange(
  clientId: string,
  code: string,
  verifier: string,
): Promise<{ accessToken: string; scope: string }> {
  const response = await fetch(`${apex}/api/mcp/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: httpsCallback,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${apex}/api/mcp`,
    }),
  });
  const body = (await response.json()) as { access_token?: string; scope?: string; error?: string };
  expect(response.status, JSON.stringify(body)).toBe(200);
  if (!body.access_token?.startsWith('csmcp_') || !body.scope)
    throw new Error('missing access token');
  return { accessToken: body.access_token, scope: body.scope };
}

async function rpc(token: string, method: string, params?: Record<string, unknown>, id = 1) {
  const response = await fetch(`${apex}/api/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await response.text();
  return { status: response.status, body: parseMcpBody(text), text };
}

function toolText(body: { result?: { content?: { text?: string }[] } }): string {
  return body.result?.content?.[0]?.text ?? '';
}

test('owner and cleaner OAuth tokens stay inside the QA workspace', async ({ browser }) => {
  test.setTimeout(90_000);
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const residentialId = accounts.residential.tenantId;
  const commercialId = accounts.commercial.tenantId;
  const quoteId = '11111111-1111-4111-8111-111111111891';
  const invoiceId = '11111111-1111-4111-8111-111111111892';
  const otherInvoiceId = '22222222-2222-4222-8222-222222222892';

  await ensureTenantQuotePipelineStages(admin, residentialId);
  const { data: stage, error: stageError } = await admin
    .from('tenant_quote_pipeline_stages')
    .select('id')
    .eq('tenant_id', residentialId)
    .eq('system_status', 'sent')
    .maybeSingle();
  if (stageError || !stage) throw new Error(stageError?.message ?? 'missing quote stage');
  const stageId = stage.id;

  const quoteInsert = await admin.from('tenant_quotes').upsert(
    {
      id: quoteId,
      tenant_id: residentialId,
      customer_id: accounts.residential.customers.riley.id,
      title: 'MCP QA quote',
      status: 'sent',
      amount_cents: 18000,
      pipeline_stage_id: stageId,
    },
    { onConflict: 'id' },
  );
  if (quoteInsert.error) throw new Error(quoteInsert.error.message);

  const invoiceInsert = await admin.from('tenant_invoices').upsert(
    {
      id: invoiceId,
      tenant_id: residentialId,
      customer_id: accounts.residential.customers.riley.id,
      title: 'MCP QA invoice',
      status: 'open',
      amount_cents: 15000,
      amount_paid_cents: 0,
    },
    { onConflict: 'id' },
  );
  if (invoiceInsert.error) throw new Error(invoiceInsert.error.message);

  const otherInvoice = await admin.from('tenant_invoices').upsert(
    {
      id: otherInvoiceId,
      tenant_id: commercialId,
      customer_id: accounts.commercial.customers.quinn.id,
      title: 'MCP other tenant invoice',
      status: 'open',
      amount_cents: 500000,
      amount_paid_cents: 0,
    },
    { onConflict: 'id' },
  );
  if (otherInvoice.error) throw new Error(otherInvoice.error.message);

  const metadata = await fetch(`${apex}/.well-known/oauth-protected-resource`);
  expect(metadata.status).toBe(200);
  const metadataBody = (await metadata.json()) as { resource?: string };
  expect(metadataBody.resource).toBe(`${apex}/api/mcp`);

  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  const ownerClient = await registerClient('QA owner inspector');
  const ownerPkce = verifierPair();
  const ownerCode = await authorize(
    ownerPage,
    accounts.residential.owner.email,
    ownerClient,
    ownerPkce.challenge,
  );
  const ownerIssued = await exchange(ownerClient, ownerCode, ownerPkce.verifier);
  expect(ownerIssued.scope).toBe('mcp:read');
  const ownerToken = ownerIssued.accessToken;

  const listed = await rpc(ownerToken, 'tools/list', {}, 2);
  expect(listed.status).toBe(200);
  const toolNames = (listed.body.result?.tools ?? []).map((tool) => tool.name);
  expect(toolNames).toEqual(
    expect.arrayContaining([
      'list_upcoming_visits',
      'get_visit',
      'search_clients',
      'get_client',
      'list_quotes',
      'list_invoices',
      'get_website',
    ]),
  );
  expect(toolNames).not.toContain('create_client');
  expect(toolNames).not.toContain('update_website');
  const deniedWrite = await rpc(
    ownerToken,
    'tools/call',
    { name: 'create_client', arguments: { first_name: 'Nope', idempotency_key: 'read-only-key' } },
    14,
  );
  expect(deniedWrite.status).toBe(403);
  expect(deniedWrite.text).toContain('insufficient_scope');

  const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const to = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const visits = await rpc(
    ownerToken,
    'tools/call',
    {
      name: 'list_upcoming_visits',
      arguments: { from, to },
    },
    3,
  );
  const visitText = toolText(visits.body);
  expect(visitText).toContain('Route locked');
  expect(visitText).not.toContain('Quinn');

  const oneVisit = await rpc(
    ownerToken,
    'tools/call',
    {
      name: 'get_visit',
      arguments: { visit_id: accounts.commercial.visitId },
    },
    4,
  );
  expect(toolText(oneVisit.body)).toContain('not found');

  const clients = await rpc(
    ownerToken,
    'tools/call',
    {
      name: 'search_clients',
      arguments: { query: 'Quinn' },
    },
    5,
  );
  expect(toolText(clients.body)).not.toContain('Quinn Example');

  const riley = await rpc(
    ownerToken,
    'tools/call',
    {
      name: 'get_client',
      arguments: { client_id: accounts.residential.customers.riley.id },
    },
    6,
  );
  expect(toolText(riley.body)).toContain('Riley');
  expect(toolText(riley.body)).not.toContain('access_codes');

  const otherClient = await rpc(
    ownerToken,
    'tools/call',
    {
      name: 'get_client',
      arguments: { client_id: accounts.commercial.customers.quinn.id },
    },
    7,
  );
  expect(toolText(otherClient.body)).toContain('not found');

  const quotes = await rpc(
    ownerToken,
    'tools/call',
    {
      name: 'list_quotes',
      arguments: { status: 'sent' },
    },
    8,
  );
  expect(toolText(quotes.body)).toContain('MCP QA quote');

  const invoices = await rpc(
    ownerToken,
    'tools/call',
    {
      name: 'list_invoices',
      arguments: { status: 'open' },
    },
    9,
  );
  const invoiceText = toolText(invoices.body);
  expect(invoiceText).toContain('MCP QA invoice');
  expect(invoiceText).toContain('15000');
  expect(invoiceText).not.toContain('MCP other tenant invoice');
  expect(invoiceText).not.toContain(otherInvoiceId);

  const cleanerContext: BrowserContext = await browser.newContext();
  const cleanerPage = await cleanerContext.newPage();
  const cleanerClient = await registerClient('QA cleaner inspector');
  const cleanerPkce = verifierPair();
  const cleanerCode = await authorize(
    cleanerPage,
    accounts.residential.cleaner.email,
    cleanerClient,
    cleanerPkce.challenge,
  );
  const cleanerIssued = await exchange(cleanerClient, cleanerCode, cleanerPkce.verifier);
  const cleanerToken = cleanerIssued.accessToken;
  const cleanerTools = await rpc(cleanerToken, 'tools/list', {}, 10);
  const cleanerNames = (cleanerTools.body.result?.tools ?? []).map((tool) => tool.name);
  expect(cleanerNames).toEqual(['list_upcoming_visits', 'get_visit']);
  const cleanerVisits = await rpc(
    cleanerToken,
    'tools/call',
    {
      name: 'list_upcoming_visits',
      arguments: { from, to },
    },
    11,
  );
  const assignedVisit = accounts.residential.visits.find((visit) => visit.title === 'Route locked');
  const otherVisit = accounts.residential.visits.find((visit) => visit.assignee === 'owner');
  if (!assignedVisit || !otherVisit) throw new Error('QA visits are missing.');
  const cleanerText = toolText(cleanerVisits.body);
  expect(cleanerText).toContain(assignedVisit.id);
  expect(cleanerText).not.toContain(otherVisit.id);
  expect(cleanerText).not.toContain('expected_amount_cents');
  const cleanerBilling = await rpc(
    cleanerToken,
    'tools/call',
    {
      name: 'list_invoices',
      arguments: {},
    },
    12,
  );
  expect(cleanerBilling.body.error?.message ?? toolText(cleanerBilling.body)).toMatch(
    /not found|unknown tool|billing/i,
  );

  await signIn(ownerPage, residentialOrigin, accounts.residential.owner.email);
  await ownerPage.goto(`${residentialOrigin}/settings/ai-apps`);
  await expect(ownerPage.getByRole('heading', { name: 'Connected AI apps' })).toBeVisible();
  await expect(ownerPage.getByText('QA owner inspector')).toBeVisible();
  await ownerPage
    .locator('li')
    .filter({ hasText: 'QA owner inspector' })
    .getByRole('button', { name: 'Revoke' })
    .click();
  await expect(ownerPage.getByText('That app is disconnected.')).toBeVisible();
  const afterRevoke = await rpc(ownerToken, 'tools/list', {}, 13);
  expect(afterRevoke.status).toBe(401);

  await cleanerContext.close();
  await ownerContext.close();
});

test('mcp:write is opt-in and stays inside the workspace', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const clientId = await registerClient('QA write inspector', 'mcp:read mcp:write');
  const readPkce = verifierPair();
  const readCode = await authorize(
    page,
    accounts.residential.owner.email,
    clientId,
    readPkce.challenge,
    {
      scope: 'mcp:read mcp:write',
    },
  );
  const readIssued = await exchange(clientId, readCode, readPkce.verifier);
  expect(readIssued.scope).toBe('mcp:read');
  const denied = await rpc(readIssued.accessToken, 'tools/call', {
    name: 'create_client',
    arguments: { first_name: 'Blocked', idempotency_key: 'blocked-write-1' },
  });
  expect(denied.status).toBe(403);
  expect(denied.text).toContain('insufficient_scope');

  const writePkce = verifierPair();
  const writeCode = await authorize(
    page,
    accounts.residential.owner.email,
    clientId,
    writePkce.challenge,
    {
      scope: 'mcp:read mcp:write',
      allowWrite: true,
    },
  );
  const writeIssued = await exchange(clientId, writeCode, writePkce.verifier);
  expect(writeIssued.scope).toBe('mcp:read mcp:write');
  const token = writeIssued.accessToken;
  const listed = await rpc(token, 'tools/list', {}, 2);
  const names = (listed.body.result?.tools ?? []).map((tool) => tool.name);
  expect(names).toEqual(
    expect.arrayContaining([
      'create_client',
      'update_client',
      'create_visit',
      'update_visit',
      'create_quote',
      'update_quote',
      'update_website',
      'update_website_page',
      'create_invoice',
      'update_invoice',
      'record_payment',
      'create_message',
    ]),
  );

  const invalid = await rpc(
    token,
    'tools/call',
    {
      name: 'create_client',
      arguments: { idempotency_key: 'missing-name-1', tenant_id: accounts.commercial.tenantId },
    },
    3,
  );
  expect(invalid.status).toBe(200);
  expect(toolText(invalid.body)).toMatch(/workspace comes from the connection|first_name/i);

  const key = `client${Date.now().toString(36)}`;
  const created = await rpc(
    token,
    'tools/call',
    {
      name: 'create_client',
      arguments: {
        idempotency_key: key,
        first_name: 'Mcpwrite',
        last_name: key.slice(0, 12),
        notes: 'Office note from the connector',
      },
    },
    4,
  );
  const createdBody = JSON.parse(toolText(created.body)) as {
    client_id?: string;
    replayed?: boolean;
  };
  expect(created.status).toBe(200);
  expect(createdBody.client_id).toMatch(/^[0-9a-f-]{36}$/i);
  const replay = await rpc(
    token,
    'tools/call',
    {
      name: 'create_client',
      arguments: {
        idempotency_key: key,
        first_name: 'Mcpwrite',
        last_name: key.slice(0, 12),
        notes: 'Office note from the connector',
      },
    },
    5,
  );
  const replayBody = JSON.parse(toolText(replay.body)) as {
    client_id?: string;
    replayed?: boolean;
  };
  expect(replayBody.client_id).toBe(createdBody.client_id);
  expect(replayBody.replayed).toBe(true);
  const mismatched = await rpc(
    token,
    'tools/call',
    {
      name: 'create_client',
      arguments: {
        idempotency_key: key,
        first_name: 'Mcpwrite',
        last_name: 'Other',
      },
    },
    15,
  );
  expect(toolText(mismatched.body)).toMatch(/different input/i);

  const foreignVisit = await rpc(
    token,
    'tools/call',
    {
      name: 'create_visit',
      arguments: {
        idempotency_key: `visitforeign${key}`,
        customer_id: accounts.commercial.customers.quinn.id,
        starts_at: new Date(Date.now() + 3_600_000).toISOString(),
        ends_at: new Date(Date.now() + 7_200_000).toISOString(),
      },
    },
    6,
  );
  expect(toolText(foreignVisit.body)).toContain('not found');

  const starts = new Date(Date.now() + 86_400_000);
  const ends = new Date(starts.getTime() + 3_600_000);
  const visit = await rpc(
    token,
    'tools/call',
    {
      name: 'create_visit',
      arguments: {
        idempotency_key: `visit${key}`,
        customer_id: createdBody.client_id,
        title: `Connector visit ${key}`,
        notes: 'Bring the labeled supplies',
        starts_at: starts.toISOString(),
        ends_at: ends.toISOString(),
      },
    },
    7,
  );
  const visitBody = JSON.parse(toolText(visit.body)) as { visit_id?: string };
  expect(visitBody.visit_id).toMatch(/^[0-9a-f-]{36}$/i);
  const noted = await rpc(
    token,
    'tools/call',
    {
      name: 'update_visit',
      arguments: { visit_id: visitBody.visit_id, notes: 'Updated job note' },
    },
    8,
  );
  expect(toolText(noted.body)).toContain(visitBody.visit_id ?? '');
  const loaded = await rpc(
    token,
    'tools/call',
    {
      name: 'get_visit',
      arguments: { visit_id: visitBody.visit_id },
    },
    9,
  );
  expect(toolText(loaded.body)).toContain('Updated job note');

  const quote = await rpc(
    token,
    'tools/call',
    {
      name: 'create_quote',
      arguments: {
        idempotency_key: `quote${key}`,
        customer_id: createdBody.client_id,
        title: `Connector quote ${key}`,
        lines: [{ label: 'Deep clean', amount_cents: 15000 }],
      },
    },
    10,
  );
  const quoteBody = JSON.parse(toolText(quote.body)) as { quote_id?: string; status?: string };
  expect(quoteBody.status).toBe('draft');
  const quoteNotes = await rpc(
    token,
    'tools/call',
    {
      name: 'update_quote',
      arguments: { quote_id: quoteBody.quote_id, notes: 'Draft note only' },
    },
    11,
  );
  expect(toolText(quoteNotes.body)).toContain('draft');

  const priced = await rpc(
    token,
    'tools/call',
    {
      name: 'create_visit',
      arguments: {
        idempotency_key: `priced${key}`,
        customer_id: createdBody.client_id,
        starts_at: starts.toISOString(),
        ends_at: ends.toISOString(),
        expected_amount_cents: 100,
      },
    },
    12,
  );
  expect(toolText(priced.body)).toMatch(/cannot change billing/i);

  await context.close();
});
