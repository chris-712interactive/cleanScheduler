'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { SeriesPreviewList } from '../SeriesPreviewList';
import { parseTenantDatetimeLocalToIso } from '@/lib/datetime/parseTenantDatetimeLocal';
import {
  RECURRING_SERIES_PRESETS,
  recurringPresetIdForRrule,
  rruleForRecurringPreset,
} from '@/lib/schedule/recurringPresets';
import { previewSeriesVisits } from '@/lib/schedule/seriesVisitPreview';
import { updateRecurringVisitRuleAction } from './actions';
import styles from '../schedule.module.scss';

const KEEP_PATTERN = '__keep__';

export function RecurringRuleEditForm({
  tenantSlug,
  tenantTimezone,
  ruleId,
  rruleDefinition,
  anchorLocal,
  durationMinutes,
  currentCleanerName,
  skipStartsAt,
  cleanerOptions,
  savedCrews = [],
  currentSavedCrewName = '',
}: {
  tenantSlug: string;
  tenantTimezone: string;
  ruleId: string;
  rruleDefinition: string;
  anchorLocal: string;
  durationMinutes: number;
  currentCleanerName: string;
  skipStartsAt: string[];
  cleanerOptions: { id: string; label: string }[];
  savedCrews?: { id: string; name: string; memberNames: string }[];
  currentSavedCrewName?: string;
}) {
  const knownPreset = recurringPresetIdForRrule(rruleDefinition);
  const [preset, setPreset] = useState(knownPreset ?? KEEP_PATTERN);
  const [startsAt, setStartsAt] = useState(anchorLocal);
  const [cleanerId, setCleanerId] = useState('');
  const [savedCrewId, setSavedCrewId] = useState('');

  const preview = useMemo(() => {
    const nextRrule = preset === KEEP_PATTERN ? rruleDefinition : rruleForRecurringPreset(preset);
    const anchorStartsAt = parseTenantDatetimeLocalToIso(startsAt, tenantTimezone);
    if (!nextRrule || !anchorStartsAt) return [];
    const selected = cleanerOptions.find((cleaner) => cleaner.id === cleanerId);
    const selectedCrew = savedCrews.find((crew) => crew.id === savedCrewId);
    const cleanerName = selectedCrew
      ? selectedCrew.memberNames || selectedCrew.name
      : selected
        ? selected.label.replace(/\s*\([^)]*\)\s*$/, '')
        : currentCleanerName;
    return previewSeriesVisits({
      rruleDefinition: nextRrule,
      anchorStartsAt,
      durationMinutes,
      timeZone: tenantTimezone,
      cleanerName,
      skipStartsAt,
    });
  }, [
    cleanerId,
    cleanerOptions,
    currentCleanerName,
    savedCrewId,
    savedCrews,
    durationMinutes,
    preset,
    rruleDefinition,
    skipStartsAt,
    startsAt,
    tenantTimezone,
  ]);

  return (
    <form action={updateRecurringVisitRuleAction} className={styles.form}>
      <input type="hidden" name="tenant_slug" value={tenantSlug} />
      <input type="hidden" name="rule_id" value={ruleId} />
      <label className={styles.label}>
        Pattern
        <select
          name="preset"
          className={styles.select}
          value={preset}
          onChange={(event) => setPreset(event.target.value)}
        >
          {knownPreset ? null : <option value={KEEP_PATTERN}>Keep current pattern</option>}
          {RECURRING_SERIES_PRESETS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.label}>
        Series time ({tenantTimezone})
        <input
          name="starts_at"
          className={styles.input}
          type="datetime-local"
          required
          value={startsAt}
          onChange={(event) => setStartsAt(event.target.value)}
        />
      </label>
      <label className={styles.label}>
        Cleaner for upcoming visits
        <select
          name="cleaner_user_id"
          className={styles.select}
          value={cleanerId}
          onChange={(event) => setCleanerId(event.target.value)}
        >
          <option value="">Leave the current crew</option>
          {cleanerOptions.map((cleaner) => (
            <option key={cleaner.id} value={cleaner.id}>
              {cleaner.label}
            </option>
          ))}
        </select>
      </label>
      {savedCrews.length > 0 ? (
        <label className={styles.label}>
          Saved crew{currentSavedCrewName ? ` (currently ${currentSavedCrewName})` : ''}
          <select
            name="saved_crew_id"
            className={styles.select}
            value={savedCrewId}
            onChange={(event) => setSavedCrewId(event.target.value)}
          >
            <option value="">Leave the saved crew</option>
            <option value="__clear__">No saved crew</option>
            {savedCrews.map((crew) => (
              <option key={crew.id} value={crew.id}>
                {crew.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <SeriesPreviewList
        visits={preview}
        hint="These are the visits this series will have over the next 60 days if you save."
      />
      <Button type="submit" variant="secondary">
        Save series
      </Button>
    </form>
  );
}
