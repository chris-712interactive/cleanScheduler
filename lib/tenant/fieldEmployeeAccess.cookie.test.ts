import { describe, expect, it } from 'vitest';
import { fieldEmployeeVisitDroppedCookieSecure } from '@/lib/tenant/fieldEmployeeAccess';

describe('fieldEmployeeVisitDroppedCookieSecure', () => {
  it('is secure on hosted production and https, and open on local http', () => {
    expect(
      fieldEmployeeVisitDroppedCookieSecure({
        nodeEnv: 'production',
        appEnv: 'prod',
        forwardedProto: 'https',
      }),
    ).toBe(true);
    expect(
      fieldEmployeeVisitDroppedCookieSecure({
        nodeEnv: 'production',
        appEnv: 'dev',
        forwardedProto: 'http',
      }),
    ).toBe(true);
    expect(
      fieldEmployeeVisitDroppedCookieSecure({
        nodeEnv: 'production',
        appEnv: 'local',
        forwardedProto: null,
      }),
    ).toBe(false);
    expect(
      fieldEmployeeVisitDroppedCookieSecure({
        nodeEnv: 'production',
        appEnv: 'local',
        forwardedProto: 'http',
      }),
    ).toBe(false);
    expect(
      fieldEmployeeVisitDroppedCookieSecure({
        nodeEnv: 'development',
        appEnv: 'local',
        forwardedProto: null,
      }),
    ).toBe(false);
    expect(
      fieldEmployeeVisitDroppedCookieSecure({
        nodeEnv: 'development',
        appEnv: 'local',
        forwardedProto: 'https',
      }),
    ).toBe(true);
    expect(
      fieldEmployeeVisitDroppedCookieSecure({
        nodeEnv: 'production',
        appEnv: 'local',
        forwardedProto: 'https, http',
      }),
    ).toBe(true);
  });
});
