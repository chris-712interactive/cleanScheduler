import { isOutboundSuppressed } from '@/lib/outbound/suppression';
import { readRoutingEngineConfig, readRoutingEngineTimeoutMs } from '@/lib/routing/engineConfig';
import {
  failureReason,
  pointsMatch,
  postJson,
  readMatrix,
  usablePoint,
} from '@/lib/routing/engineOptimizer';
import { logRoutingFallback } from '@/lib/routing/routingLog';
import { driveGapKey } from '@/lib/schedule/dayBookGaps';
import type { LatLng } from '@/lib/schedule/optimizer/types';

export type OrderedDriveStop = {
  id: string;
  point: LatLng | null;
};

const MAX_MATRIX_STOPS = 25;

/**
 * Drive seconds between stops in the order given.
 * The same stored coordinates are 0 minutes. Any other pair uses the
 * routing engine's time matrix. A missing point, a suppressed or unset
 * engine, or a matrix miss stays null. Straight-line minutes are not used.
 */
export async function driveSecondsForOrderedStops(
  stops: readonly OrderedDriveStop[],
  options: { fetchImpl?: typeof fetch } = {},
): Promise<Map<string, number | null>> {
  const seconds = new Map<string, number | null>();
  const pending: Array<{ fromId: string; toId: string; from: LatLng; to: LatLng }> = [];

  for (let index = 0; index < stops.length - 1; index += 1) {
    const from = stops[index];
    const to = stops[index + 1];
    if (!from || !to) continue;
    const fromPoint = usablePoint(from.point);
    const toPoint = usablePoint(to.point);
    if (!fromPoint || !toPoint) {
      seconds.set(driveGapKey(from.id, to.id), null);
      continue;
    }
    if (pointsMatch(fromPoint, toPoint)) {
      seconds.set(driveGapKey(from.id, to.id), 0);
      continue;
    }
    seconds.set(driveGapKey(from.id, to.id), null);
    pending.push({ fromId: from.id, toId: to.id, from: fromPoint, to: toPoint });
  }

  if (pending.length === 0) return seconds;

  let suppressed = false;
  try {
    suppressed = isOutboundSuppressed();
  } catch {
    return seconds;
  }
  if (suppressed) return seconds;

  const config = readRoutingEngineConfig(process.env);
  if (!config) return seconds;

  const uniqueIds = new Set<string>();
  for (const leg of pending) {
    uniqueIds.add(leg.fromId);
    uniqueIds.add(leg.toId);
  }
  if (uniqueIds.size > MAX_MATRIX_STOPS) return seconds;

  const locations: LatLng[] = [];
  const indexOf = (point: LatLng) => {
    const found = locations.findIndex((item) => pointsMatch(item, point));
    if (found >= 0) return found;
    locations.push(point);
    return locations.length - 1;
  };
  const indexed = pending.map((leg) => ({
    ...leg,
    fromIndex: indexOf(leg.from),
    toIndex: indexOf(leg.to),
  }));

  try {
    const payload = await postJson(
      `${config.baseUrl}/valhalla/sources_to_targets`,
      config.token,
      {
        sources: locations.map((point) => ({ lat: point.lat, lon: point.lng })),
        targets: locations.map((point) => ({ lat: point.lat, lon: point.lng })),
        costing: 'auto',
        units: 'miles',
      },
      AbortSignal.timeout(readRoutingEngineTimeoutMs(process.env)),
      options.fetchImpl ?? fetch,
    );
    const matrix = readMatrix(payload, locations.length);
    if (!matrix) {
      logRoutingFallback('bad-response');
      return seconds;
    }
    for (const leg of indexed) {
      const value = matrix.seconds[leg.fromIndex]?.[leg.toIndex];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        seconds.set(driveGapKey(leg.fromId, leg.toId), Math.round(value));
      }
    }
  } catch (error) {
    logRoutingFallback(failureReason(error));
  }

  return seconds;
}
