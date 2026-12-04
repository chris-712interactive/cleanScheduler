import { afterEach, describe, expect, it, vi } from 'vitest';
import { driveGapKey } from '@/lib/schedule/dayBookGaps';
import { driveSecondsForOrderedStops } from '@/lib/routing/orderedStopDriveLegs';

const TOKEN = 'test-token-value';
const BASE = 'https://routing.example.test';

function enableEngine(): void {
  vi.stubEnv('ROUTING_ENGINE_URL', BASE);
  vi.stubEnv('ROUTING_ENGINE_TOKEN', TOKEN);
  vi.stubEnv('OUTBOUND_SUPPRESSED', '');
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('NEXT_PUBLIC_APP_DOMAIN', 'localhost');
}

function matrix(seconds: number[][]) {
  return {
    sources_to_targets: seconds.map((row, rowIndex) =>
      row.map((time, column) => ({
        time: rowIndex === column ? 0 : time,
        distance: rowIndex === column ? 0 : 1,
      })),
    ),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('ordered stop drive legs', () => {
  it('reads engine drive seconds and leaves a missing point unknown', async () => {
    enableEngine();
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify(
          matrix([
            [0, 600],
            [600, 0],
          ]),
        ),
        { status: 200 },
      );
    });

    const seconds = await driveSecondsForOrderedStops(
      [
        { id: 'a', point: { lat: 35.5, lng: -82.5 } },
        { id: 'b', point: { lat: 35.6, lng: -82.6 } },
        { id: 'c', point: null },
      ],
      { fetchImpl },
    );

    expect(seconds.get(driveGapKey('a', 'b'))).toBe(600);
    expect(seconds.get(driveGapKey('b', 'c'))).toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('uses zero for the same stored point and does not call the engine', async () => {
    enableEngine();
    const fetchImpl = vi.fn();
    const point = { lat: 35.5, lng: -82.5 };
    const seconds = await driveSecondsForOrderedStops(
      [
        { id: 'a', point },
        { id: 'b', point: { ...point } },
      ],
      { fetchImpl },
    );
    expect(seconds.get(driveGapKey('a', 'b'))).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('leaves the gap unknown when the engine is unset', async () => {
    vi.stubEnv('ROUTING_ENGINE_URL', '');
    vi.stubEnv('ROUTING_ENGINE_TOKEN', '');
    vi.stubEnv('OUTBOUND_SUPPRESSED', '');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('VERCEL_ENV', '');
    const fetchImpl = vi.fn();
    const seconds = await driveSecondsForOrderedStops(
      [
        { id: 'a', point: { lat: 35.5, lng: -82.5 } },
        { id: 'b', point: { lat: 36, lng: -83 } },
      ],
      { fetchImpl },
    );
    expect(seconds.get(driveGapKey('a', 'b'))).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not guess a drive time when outbound calls are suppressed', async () => {
    enableEngine();
    vi.stubEnv('OUTBOUND_SUPPRESSED', '1');
    const fetchImpl = vi.fn();
    const seconds = await driveSecondsForOrderedStops(
      [
        { id: 'a', point: { lat: 35.5, lng: -82.5 } },
        { id: 'b', point: { lat: 36, lng: -83 } },
      ],
      { fetchImpl },
    );
    expect(seconds.get(driveGapKey('a', 'b'))).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
