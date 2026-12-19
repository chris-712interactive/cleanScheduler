import { describe, expect, it } from 'vitest';
import {
  QUALITY_LOG_ERRORS,
  qualityEventCountLabel,
  qualityEventsByProperty,
  qualityEventsForProperty,
  qualityEventsForVisitView,
  qualityLogSaveError,
  type QualityEventRecord,
} from '@/lib/visits/visitQualityEvents';

const homeComplaint: QualityEventRecord = {
  id: 'e-home',
  kind: 'complaint',
  note: 'Missed the baseboards',
  occurredAt: '2026-06-01T15:00:00.000Z',
  visitId: 'visit-home',
  visitTitle: 'Monday clean',
  propertyId: 'prop-home',
  propertyLabel: 'Riley home',
  customerId: 'riley',
};

const homeReclean: QualityEventRecord = {
  id: 'e-reclean',
  kind: 'reclean',
  note: 'Redo the kitchen',
  occurredAt: '2026-06-02T15:00:00.000Z',
  visitId: 'visit-home-later',
  visitTitle: 'Follow-up',
  propertyId: 'prop-home',
  propertyLabel: 'Riley home',
  customerId: 'riley',
};

const westComplaint: QualityEventRecord = {
  id: 'e-west',
  kind: 'complaint',
  note: 'West gate code',
  occurredAt: '2026-06-03T15:00:00.000Z',
  visitId: 'visit-west',
  visitTitle: 'West clean',
  propertyId: 'prop-west',
  propertyLabel: 'Riley west',
  customerId: 'riley',
};

const otherCustomer: QualityEventRecord = {
  ...homeComplaint,
  id: 'e-other',
  note: 'Other customer',
  visitId: 'visit-other',
  propertyId: null,
  propertyLabel: null,
  customerId: 'casey',
};

const events = [homeComplaint, homeReclean, westComplaint, otherCustomer];

describe('visit quality event visibility', () => {
  it('keeps the open visit and the same property, and drops other properties and customers', () => {
    expect(
      qualityEventsForVisitView(events, { visitId: 'visit-home', propertyId: 'prop-home' }).map(
        (event) => event.id,
      ),
    ).toEqual(['e-home', 'e-reclean']);
  });

  it('keeps only the open visit when that visit has no property', () => {
    const unplaced: QualityEventRecord = {
      ...homeComplaint,
      id: 'e-none',
      propertyId: null,
      propertyLabel: null,
    };
    expect(
      qualityEventsForVisitView([unplaced, westComplaint], {
        visitId: 'visit-home',
        propertyId: null,
      }).map((event) => event.id),
    ).toEqual(['e-none']);
  });

  it('groups property pages by service location', () => {
    expect(qualityEventsForProperty(events, 'prop-home').map((event) => event.id)).toEqual([
      'e-home',
      'e-reclean',
    ]);
    expect(qualityEventsByProperty(events)['prop-west']?.map((event) => event.note)).toEqual([
      'West gate code',
    ]);
    expect(qualityEventsByProperty(events)['prop-other']).toBeUndefined();
  });

  it('counts complaints and re-cleans for the property summary', () => {
    expect(qualityEventCountLabel([homeComplaint, homeReclean, westComplaint])).toBe(
      '2 complaints · 1 re-clean',
    );
    expect(qualityEventCountLabel([])).toBeNull();
  });

  it('turns a missing quality table into a setup message and other failures into a retry', () => {
    expect(qualityLogSaveError('complaint', { code: '42P01', message: 'missing' })).toBe(
      QUALITY_LOG_ERRORS.unavailable,
    );
    expect(
      qualityLogSaveError('complaint', {
        code: 'PGRST205',
        message: 'tenant_visit_quality_events schema cache',
      }),
    ).toBe(QUALITY_LOG_ERRORS.unavailable);
    expect(qualityLogSaveError('complaint', { message: 'duplicate' })).toBe(
      'Could not save this complaint. Try again.',
    );
    expect(qualityLogSaveError('reclean', { message: 'duplicate' })).toBe(
      'Could not save this re-clean. Try again.',
    );
  });
});
