import { beforeAll, describe, expect, it } from 'vitest';
import { defaultPermissionsForSystemRole } from '@/lib/tenant/permissionCatalog';
import { actorFromMembership, mcpToolsFor, toolCallGate, type McpActor } from '@/lib/mcp/access';
import { handleMcpTransport } from '@/lib/mcp/server';
import { parseUpdateWebsite, parseUpdateWebsitePage } from '@/lib/mcp/websiteWriteInput';
import {
  parseWebsiteAccentHex,
  parseWebsiteCtaHref,
  sanitizeWebsitePlainText,
  sanitizeWebsiteSections,
} from '@/lib/tenantSite/websiteEditorInput';
import type { Database } from '@/lib/supabase/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111510';
const GRANT = '11111111-1111-4111-8111-111111111511';
const PAGE_A = '11111111-1111-4111-8111-111111111601';
const PAGE_B = '22222222-2222-4222-8222-222222222601';

type Row = Record<string, unknown>;

function actor(
  role: 'owner' | 'admin' | 'employee' | 'viewer',
  scope: 'mcp:read' | 'mcp:read mcp:write',
  tenantId = TENANT_A,
): McpActor {
  return actorFromMembership({
    userId: USER,
    membershipTenantId: tenantId,
    role,
    permissions: defaultPermissionsForSystemRole(role),
    scope,
    grantId: GRANT,
  });
}

function call(name: string, args: Record<string, unknown> = {}) {
  return new Request('http://lvh.me:3000/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
}

function toolPayload(body: { result?: { content?: { text?: string }[]; isError?: boolean } }) {
  const text = body.result?.content?.[0]?.text ?? '';
  return {
    text,
    isError: Boolean(body.result?.isError),
    json: text.startsWith('{') ? JSON.parse(text) : null,
  };
}

class Query {
  private filters: Array<(row: Row) => boolean> = [];
  private patch: Row | null = null;
  private inserted: Row | null = null;
  private orderKey: string | null = null;

  constructor(
    private readonly table: string,
    private readonly store: Record<string, Row[]>,
  ) {}

  select() {
    return this;
  }

  insert(row: Row) {
    this.inserted = { ...row, id: row.id ?? crypto.randomUUID() };
    return this;
  }

  update(row: Row) {
    this.patch = row;
    return this;
  }

  delete() {
    this.patch = { __delete: true };
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  order(column: string) {
    this.orderKey = column;
    return this;
  }

  private rows(): Row[] {
    let rows = (this.store[this.table] ?? []).filter((row) => this.filters.every((fn) => fn(row)));
    if (this.orderKey) {
      const key = this.orderKey;
      rows = [...rows].sort((a, b) => Number(a[key] ?? 0) - Number(b[key] ?? 0));
    }
    return rows;
  }

  private apply(): Row[] {
    if (this.inserted) {
      const table = this.store[this.table] ?? [];
      table.push(this.inserted);
      this.store[this.table] = table;
      return [this.inserted];
    }
    const matched = this.rows();
    if (this.patch?.__delete) {
      this.store[this.table] = (this.store[this.table] ?? []).filter(
        (row) => !matched.includes(row),
      );
      return matched;
    }
    if (this.patch) {
      for (const row of matched) Object.assign(row, this.patch);
    }
    return matched;
  }

  maybeSingle() {
    const rows = this.apply();
    return Promise.resolve({ data: rows[0] ?? null, error: null });
  }

  then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
    return Promise.resolve({ data: this.apply(), error: null }).then(resolve);
  }
}

function fakeAdmin(store: Record<string, Row[]>): SupabaseClient<Database> {
  return {
    from(table: string) {
      return new Query(table, store);
    },
  } as unknown as SupabaseClient<Database>;
}

function seedStore(): Record<string, Row[]> {
  return {
    tenant_billing_accounts: [
      { tenant_id: TENANT_A, platform_plan: 'business', status: 'active' },
      { tenant_id: TENANT_B, platform_plan: 'business', status: 'active' },
    ],
    tenants: [
      { id: TENANT_A, slug: 'alpha-clean', name: 'Alpha Clean' },
      { id: TENANT_B, slug: 'beta-clean', name: 'Beta Clean' },
    ],
    tenant_customer_portal_domains: [],
    tenant_marketing_site_settings: [
      {
        tenant_id: TENANT_A,
        is_published: false,
        homepage_slug: 'home',
        default_cta_label: 'Request a quote',
        default_cta_href: '/contact',
        contact_email: 'hello@alpha.test',
        contact_phone: '555-0100',
        service_area_summary: 'Alpha area',
        site_template: 'classic',
        color_scheme: 'custom',
        custom_accent_color: '#0D9488',
      },
      {
        tenant_id: TENANT_B,
        is_published: true,
        homepage_slug: 'home',
        default_cta_label: 'Book now',
        default_cta_href: '/contact',
        contact_email: 'secret@beta.test',
        contact_phone: null,
        service_area_summary: 'Beta only',
        site_template: 'modern',
        color_scheme: 'ocean',
        custom_accent_color: null,
      },
    ],
    tenant_marketing_pages: [
      {
        id: PAGE_A,
        tenant_id: TENANT_A,
        slug: 'home',
        page_type: 'home',
        status: 'draft',
        sort_order: 1,
        meta_title: 'Alpha home',
        meta_description: 'Alpha description',
        eyebrow: 'Welcome',
        headline: 'Alpha headline',
        lead: 'Alpha lead',
        sections: [{ title: 'Services', paragraphs: ['We clean.'], bullets: ['Homes'] }],
        faq: [{ question: 'Insured?', answer: 'Yes.' }],
        cta_title: 'Ready?',
        cta_lead: 'Call us',
        location_name: null,
        city: null,
        state: null,
        postal_code: null,
        published_at: null,
      },
      {
        id: PAGE_B,
        tenant_id: TENANT_B,
        slug: 'home',
        page_type: 'home',
        status: 'published',
        sort_order: 1,
        meta_title: 'Beta home',
        meta_description: 'Beta secret',
        eyebrow: '',
        headline: 'Beta headline',
        lead: 'Beta lead',
        sections: [],
        faq: [],
        cta_title: null,
        cta_lead: null,
        location_name: null,
        city: null,
        state: null,
        postal_code: null,
        published_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    mcp_write_requests: [],
  };
}

beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_ENV ??= 'local';
  process.env.NEXT_PUBLIC_APP_DOMAIN ??= 'lvh.me:3000';
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test-anon-key';
});

describe('MCP website sanitization', () => {
  it('strips HTML and rejects bad hex and URLs', () => {
    expect(sanitizeWebsitePlainText('<script>alert(1)</script>Hello <b>there</b>')).toBe(
      'Hello there',
    );
    expect(
      sanitizeWebsiteSections([{ title: '<i>Hi</i>', paragraphs: ['<b>Body</b>'], bullets: [] }]),
    ).toEqual([{ title: 'Hi', paragraphs: ['Body'], bullets: [] }]);
    expect(parseWebsiteAccentHex('#0d9488', true)).toBe('#0D9488');
    expect(parseWebsiteAccentHex('teal', true)).toEqual({
      error: 'Enter a hex color such as #0D9488.',
    });
    expect(parseWebsiteCtaHref('javascript:alert(1)')).toEqual({
      error: 'Use a site path or an https, mailto, or tel link.',
    });
    expect(parseWebsiteCtaHref('/contact')).toBe('/contact');
  });

  it('rejects a foreign workspace argument and a partial invalid update', () => {
    expect(parseUpdateWebsite({ tenant_id: TENANT_B, headline: 'Nope' })).toEqual({
      error: 'The workspace comes from the connection.',
    });
    expect(parseUpdateWebsite({ custom_accent_color: 'rgb(1,2,3)' })).toEqual({
      error: 'Enter a hex color such as #0D9488.',
    });
    expect(parseUpdateWebsite({ default_cta_href: 'javascript:alert(1)' })).toEqual({
      error: 'Use a site path or an https, mailto, or tel link.',
    });
    expect(
      parseUpdateWebsitePage({
        page_id: PAGE_A,
        headline: '<img src=x onerror=alert(1)>Clean homes',
      }),
    ).toMatchObject({ headline: 'Clean homes' });
  });
});

describe('MCP website tools', () => {
  it('lists website tools by scope and role', () => {
    expect(mcpToolsFor(actor('owner', 'mcp:read'))).toContain('get_website');
    expect(mcpToolsFor(actor('owner', 'mcp:read'))).not.toContain('update_website');
    expect(mcpToolsFor(actor('owner', 'mcp:read mcp:write'))).toEqual(
      expect.arrayContaining(['get_website', 'update_website', 'update_website_page']),
    );
    expect(mcpToolsFor(actor('viewer', 'mcp:read mcp:write'))).toContain('get_website');
    expect(mcpToolsFor(actor('viewer', 'mcp:read mcp:write'))).not.toContain('update_website');
    expect(mcpToolsFor(actor('employee', 'mcp:read mcp:write'))).not.toContain('get_website');
    expect(toolCallGate(actor('owner', 'mcp:read'), 'update_website')).toBe('insufficient_scope');
  });

  it('returns 403 when a read token updates the website', async () => {
    const response = await handleMcpTransport(
      call('update_website', { is_published: true }),
      fakeAdmin(seedStore()),
      actor('owner', 'mcp:read'),
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toBe('insufficient_scope');
  });

  it('reads only the connection workspace website', async () => {
    const response = await handleMcpTransport(
      call('get_website'),
      fakeAdmin(seedStore()),
      actor('owner', 'mcp:read'),
    );
    expect(response.status).toBe(200);
    const payload = toolPayload((await response.json()) as never);
    expect(payload.isError).toBe(false);
    expect(payload.json.website.custom_accent_color).toBe('#0D9488');
    expect(payload.json.website.contact_email).toBe('hello@alpha.test');
    expect(payload.json.website.pages).toHaveLength(1);
    expect(payload.json.website.pages[0].id).toBe(PAGE_A);
    expect(JSON.stringify(payload.json)).not.toContain('secret@beta.test');
    expect(JSON.stringify(payload.json)).not.toContain(PAGE_B);
  });

  it('does not return another workspace page', async () => {
    const response = await handleMcpTransport(
      call('get_website', { page_id: PAGE_B }),
      fakeAdmin(seedStore()),
      actor('owner', 'mcp:read'),
    );
    const payload = toolPayload((await response.json()) as never);
    expect(payload.isError).toBe(true);
    expect(payload.text).toMatch(/not found/i);
  });

  it('updates the website, sanitizes page copy, and writes the audit row', async () => {
    const store = seedStore();
    const admin = fakeAdmin(store);
    const writeActor = actor('owner', 'mcp:read mcp:write');

    const bad = await handleMcpTransport(
      call('update_website', {
        custom_accent_color: '#0D9488;background:url(javascript:alert(1))',
      }),
      admin,
      writeActor,
    );
    const badPayload = toolPayload((await bad.json()) as never);
    expect(badPayload.isError).toBe(true);

    const updated = await handleMcpTransport(
      call('update_website', {
        color_scheme: 'custom',
        custom_accent_color: '#12abef',
        default_cta_href: '/contact',
        contact_email: 'Office@Alpha.test',
      }),
      admin,
      writeActor,
    );
    const updatedPayload = toolPayload((await updated.json()) as never);
    expect(updatedPayload.isError).toBe(false);
    expect(store.tenant_marketing_site_settings?.[0]?.custom_accent_color).toBe('#12ABEF');
    expect(store.tenant_marketing_site_settings?.[0]?.contact_email).toBe('office@alpha.test');
    expect(store.tenant_marketing_site_settings?.[1]?.contact_email).toBe('secret@beta.test');

    const page = await handleMcpTransport(
      call('update_website_page', {
        page_id: PAGE_A,
        headline: '<b>Sparkling homes</b>',
        sections: [{ title: 'Why us', paragraphs: ['<i>Local crew</i>'], bullets: [] }],
      }),
      admin,
      writeActor,
    );
    const pagePayload = toolPayload((await page.json()) as never);
    expect(pagePayload.isError).toBe(false);
    expect(store.tenant_marketing_pages?.[0]?.headline).toBe('Sparkling homes');
    expect(store.tenant_marketing_pages?.[1]?.headline).toBe('Beta headline');

    const foreign = await handleMcpTransport(
      call('update_website_page', { page_id: PAGE_B, headline: 'Hijack' }),
      admin,
      writeActor,
    );
    const foreignPayload = toolPayload((await foreign.json()) as never);
    expect(foreignPayload.isError).toBe(true);
    expect(store.tenant_marketing_pages?.[1]?.headline).toBe('Beta headline');

    const audit = store.mcp_write_requests ?? [];
    expect(audit.some((row) => row.tool === 'update_website' && row.tenant_id === TENANT_A)).toBe(
      true,
    );
    expect(
      audit.some((row) => row.tool === 'update_website_page' && row.target_id === PAGE_A),
    ).toBe(true);
    expect(audit.every((row) => row.tenant_id === TENANT_A)).toBe(true);
  });
});
