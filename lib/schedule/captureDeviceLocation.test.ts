import { describe, expect, it } from 'vitest';
import { DEVICE_LOCATION_TIMEOUT_MS } from '@/lib/schedule/captureDeviceLocation';

describe('DEVICE_LOCATION_TIMEOUT_MS', () => {
  it('stops waiting after a few seconds', () => {
    expect(DEVICE_LOCATION_TIMEOUT_MS).toBeLessThanOrEqual(4000);
    expect(DEVICE_LOCATION_TIMEOUT_MS).toBeGreaterThanOrEqual(2000);
  });
});
