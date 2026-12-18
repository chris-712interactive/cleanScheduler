import { parseRequestedScope } from '@/lib/mcp/scopes';
import { redirectUriError, redirectUriIsRegistered } from '@/lib/mcp/redirectUri';
import { pkceVerifierMatches } from '@/lib/mcp/pkce';

export type AuthorizeRequest = {
  responseType: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  scope: string;
  resource: string;
};

export type AuthorizeFailure = { error: string; description: string; redirect: boolean };

const CLIENT_ID_RE = /^mcp_[A-Za-z0-9_-]{16,80}$/;

export function isAuthorizeRequest(
  value: AuthorizeRequest | { error: string; description: string },
): value is AuthorizeRequest {
  return 'clientId' in value;
}

export function parseAuthorizeParams(
  params: URLSearchParams,
): AuthorizeRequest | { error: string; description: string } {
  const responseType = params.get('response_type')?.trim() ?? '';
  const clientId = params.get('client_id')?.trim() ?? '';
  const redirectUri = params.get('redirect_uri')?.trim() ?? '';
  const codeChallenge = params.get('code_challenge')?.trim() ?? '';
  const codeChallengeMethod = params.get('code_challenge_method')?.trim() ?? '';
  const state = params.get('state')?.trim() ?? '';
  const resource = params.get('resource')?.trim() ?? '';
  const rawScope = params.get('scope')?.trim() ?? '';

  if (!clientId || !CLIENT_ID_RE.test(clientId)) {
    return {
      error: 'invalid_request',
      description: 'client_id is missing or not a connector client.',
    };
  }
  if (redirectUriError(redirectUri)) {
    return {
      error: 'invalid_request',
      description: 'redirect_uri is not an allowed absolute URL.',
    };
  }
  if (!state || state.length > 512) {
    return { error: 'invalid_request', description: 'state is required.' };
  }
  if (responseType !== 'code') {
    return {
      error: 'unsupported_response_type',
      description: 'Only the authorization code grant is supported.',
    };
  }
  if (codeChallengeMethod !== 'S256' || codeChallenge.length < 43 || codeChallenge.length > 128) {
    return { error: 'invalid_request', description: 'PKCE S256 code_challenge is required.' };
  }
  const parsedScope = parseRequestedScope(rawScope);
  if (!parsedScope.ok) {
    return { error: 'invalid_scope', description: parsedScope.description };
  }
  const scope = parsedScope.scope;
  if (!resource) {
    return { error: 'invalid_target', description: 'resource is required.' };
  }

  return {
    responseType,
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    state,
    scope,
    resource,
  };
}

export function authorizeAgainstClient(input: {
  request: AuthorizeRequest;
  registeredRedirects: readonly string[];
  clientRevoked: boolean;
  expectedResource: string;
}): AuthorizeFailure | { ok: true } {
  if (input.clientRevoked) {
    return {
      error: 'invalid_client',
      description: 'This app is no longer registered.',
      redirect: false,
    };
  }
  if (!redirectUriIsRegistered(input.request.redirectUri, input.registeredRedirects)) {
    return {
      error: 'invalid_request',
      description: 'redirect_uri does not match the registered app.',
      redirect: false,
    };
  }
  if (input.request.resource !== input.expectedResource) {
    return {
      error: 'invalid_target',
      description: 'resource must be this Clean Scheduler connector.',
      redirect: true,
    };
  }
  return { ok: true };
}

export type TokenFailureCode =
  | 'invalid_client'
  | 'invalid_grant'
  | 'invalid_request'
  | 'invalid_target'
  | 'unsupported_grant_type';

export function codeExchangeAllowed(input: {
  codeFound: boolean;
  expired: boolean;
  used: boolean;
  clientIdMatches: boolean;
  redirectMatches: boolean;
  resourceMatches: boolean;
  verifierMatches: boolean;
}): { ok: true } | { error: TokenFailureCode; description: string } {
  if (!input.codeFound || input.used || input.expired) {
    return { error: 'invalid_grant', description: 'The authorization code is invalid or expired.' };
  }
  if (!input.clientIdMatches) {
    return {
      error: 'invalid_grant',
      description: 'The authorization code was issued to a different app.',
    };
  }
  if (!input.redirectMatches) {
    return {
      error: 'invalid_grant',
      description: 'redirect_uri does not match the authorization request.',
    };
  }
  if (!input.resourceMatches) {
    return {
      error: 'invalid_target',
      description: 'resource does not match the authorization request.',
    };
  }
  if (!input.verifierMatches) {
    return { error: 'invalid_grant', description: 'PKCE verification failed.' };
  }
  return { ok: true };
}

export function pkceOk(verifier: string, challenge: string): boolean {
  return pkceVerifierMatches(verifier, challenge);
}

export type RefreshDecision = 'issue' | 'reuse_revoke' | 'reject';

/** A refresh token works once. Presenting it again revokes the whole connection. */
export function refreshDecision(input: {
  found: boolean;
  grantRevoked: boolean;
  tokenRevoked: boolean;
  alreadyRotated: boolean;
  expired: boolean;
  clientIdMatches: boolean;
  resourceMatches: boolean;
}): RefreshDecision {
  if (!input.found || input.expired || !input.clientIdMatches || !input.resourceMatches) {
    return 'reject';
  }
  if (input.grantRevoked || input.tokenRevoked || input.alreadyRotated) return 'reuse_revoke';
  return 'issue';
}

export function accessTokenDecision(input: {
  found: boolean;
  expired: boolean;
  tokenRevoked: boolean;
  grantRevoked: boolean;
  resourceMatches: boolean;
  blocked: boolean;
  membershipActive: boolean;
}): 'ok' | 'reject' {
  if (
    !input.found ||
    input.expired ||
    input.tokenRevoked ||
    input.grantRevoked ||
    !input.resourceMatches ||
    input.blocked ||
    !input.membershipActive
  ) {
    return 'reject';
  }
  return 'ok';
}

export function clientAuthMethodAllowed(
  method: string,
): method is 'none' | 'client_secret_post' | 'client_secret_basic' {
  return method === 'none' || method === 'client_secret_post' || method === 'client_secret_basic';
}

export function registrationError(input: {
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  authMethod: string;
  scope: string;
}): string | null {
  const name = input.clientName.trim();
  if (!name || name.length > 120)
    return 'client_name is required and must be at most 120 characters.';
  if (/[\u0000-\u001f]/.test(name)) return 'client_name cannot include control characters.';
  if (
    input.grantTypes.some((grant) => grant !== 'authorization_code' && grant !== 'refresh_token')
  ) {
    return 'Only authorization_code and refresh_token grants are supported.';
  }
  if (input.responseTypes.some((type) => type !== 'code')) {
    return 'Only the code response type is supported.';
  }
  if (!clientAuthMethodAllowed(input.authMethod)) {
    return 'token_endpoint_auth_method must be none, client_secret_post, or client_secret_basic.';
  }
  if (input.scope && !parseRequestedScope(input.scope).ok) {
    return 'Scopes are mcp:read and, when changes are needed, mcp:read mcp:write.';
  }
  return null;
}
