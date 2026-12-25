import { describe, expect, it } from 'vitest';
import {
  isRelativeMcpAuthorizePath,
  mcpAuthorizeDocumentReturn,
  postLoginUsesDocumentNavigation,
} from '@/lib/auth/postLoginNavigation';

describe('postLoginUsesDocumentNavigation', () => {
  it('loads the portal root as a document and keeps deeper paths on the client', () => {
    expect(postLoginUsesDocumentNavigation('https://admin.dev.cleanscheduler.com/')).toBe(true);
    expect(postLoginUsesDocumentNavigation('https://admin.dev.cleanscheduler.com/?next=1')).toBe(
      true,
    );
    expect(postLoginUsesDocumentNavigation('https://admin.dev.cleanscheduler.com/tenants')).toBe(
      false,
    );
    expect(
      postLoginUsesDocumentNavigation(
        'https://qa-residential.lvh.me:3000/auth/handoff?handoff=token',
      ),
    ).toBe(true);
    expect(
      postLoginUsesDocumentNavigation('http://lvh.me:3000/mcp/authorize?client_id=mcp_abc'),
    ).toBe(false);
  });
});

describe('mcpAuthorizeDocumentReturn', () => {
  const apex = 'http://lvh.me:3000';

  it('keeps the consent return on the apex and the original query', () => {
    const query = 'client_id=mcp_abc&state=xyz&code_challenge=abc';
    const url = `${apex}/mcp/authorize?${query}`;
    expect(mcpAuthorizeDocumentReturn(url, apex)).toBe(true);
    expect(new URL(url).search).toBe(`?${query}`);
    expect(mcpAuthorizeDocumentReturn(`${apex}/mcp/authorize`, apex)).toBe(true);
  });

  it('refuses another origin, a nested path, and a userinfo URL', () => {
    expect(mcpAuthorizeDocumentReturn('https://evil.test/mcp/authorize?client_id=1', apex)).toBe(
      false,
    );
    expect(
      mcpAuthorizeDocumentReturn('http://qa-residential.lvh.me:3000/mcp/authorize', apex),
    ).toBe(false);
    expect(mcpAuthorizeDocumentReturn(`${apex}/mcp/authorize/extra`, apex)).toBe(false);
    expect(mcpAuthorizeDocumentReturn(`${apex}/mcp/authorized`, apex)).toBe(false);
    expect(mcpAuthorizeDocumentReturn('http://user:pass@lvh.me:3000/mcp/authorize', apex)).toBe(
      false,
    );
    expect(mcpAuthorizeDocumentReturn('javascript:alert(1)', apex)).toBe(false);
  });

  it('accepts only a relative consent path for the MFA return', () => {
    expect(isRelativeMcpAuthorizePath('/mcp/authorize?client_id=mcp_abc&state=xyz')).toBe(true);
    expect(isRelativeMcpAuthorizePath('/mcp/authorize')).toBe(true);
    expect(isRelativeMcpAuthorizePath('//evil.test/mcp/authorize')).toBe(false);
    expect(isRelativeMcpAuthorizePath('/mcp/authorize/extra')).toBe(false);
    expect(isRelativeMcpAuthorizePath('https://evil.test/mcp/authorize')).toBe(false);
  });
});
