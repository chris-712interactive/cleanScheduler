import type {
  ExistingServiceOffer,
  ExistingServiceTemplate,
  ServiceImportDisposition,
  ServiceImportDraft,
  ServiceImportSource,
} from '@/lib/tenant/serviceImport/types';
import { SERVICE_IMPORT_CUSTOM_LIMIT } from '@/lib/tenant/serviceImport/types';

function nameKey(name: string, kind: string): string {
  return `${name.trim().toLowerCase()}::${kind}`;
}

function offerAudience(kind: string): string {
  return kind === 'commercial' ? 'commercial' : 'residential';
}

function supportedOffer(draft: ServiceImportDraft): boolean {
  if (draft.pricingMethod === 'hourly') return false;
  if (draft.durationMinutes < 15 || draft.durationMinutes > 720) return false;
  if (draft.pricingMethod === 'per_sqft') return draft.perSqftCents > 0;
  if (draft.pricingMethod === 'beds_baths') {
    return draft.perBedroomCents > 0 || draft.perBathroomCents > 0;
  }
  return (draft.amountCents ?? 0) > 0;
}

export function disposeServiceImportDrafts(params: {
  drafts: ServiceImportDraft[];
  templates: ExistingServiceTemplate[];
  offers: ExistingServiceOffer[];
  source: ServiceImportSource;
  customTypesEnabled: boolean;
  customCount: number;
}): ServiceImportDisposition[] {
  const templatesByImport = new Map<string, ExistingServiceTemplate[]>();
  const templatesByName = new Map<string, ExistingServiceTemplate[]>();
  for (const template of params.templates) {
    if (template.importedServiceId && template.importedServiceSource === params.source) {
      const list = templatesByImport.get(template.importedServiceId) ?? [];
      list.push(template);
      templatesByImport.set(template.importedServiceId, list);
    }
    const key = nameKey(template.serviceLabel, template.jobType);
    const named = templatesByName.get(key) ?? [];
    named.push(template);
    templatesByName.set(key, named);
  }

  const offersByImport = new Map<string, ExistingServiceOffer[]>();
  const offersByTemplate = new Map<string, ExistingServiceOffer[]>();
  const offersByName = new Map<string, ExistingServiceOffer[]>();
  for (const offer of params.offers) {
    if (offer.importedServiceId && offer.importedServiceSource === params.source) {
      const list = offersByImport.get(offer.importedServiceId) ?? [];
      list.push(offer);
      offersByImport.set(offer.importedServiceId, list);
    }
    if (offer.serviceTemplateId) {
      const list = offersByTemplate.get(offer.serviceTemplateId) ?? [];
      list.push(offer);
      offersByTemplate.set(offer.serviceTemplateId, list);
    }
    const key = `${offer.name.trim().toLowerCase()}::${offer.audience}`;
    const named = offersByName.get(key) ?? [];
    named.push(offer);
    offersByName.set(key, named);
  }

  const seenImport = new Map<string, number>();
  const seenName = new Map<string, number>();
  const conflictingNames = conflictingFileNames(params.drafts);
  const conflictingIds = conflictingImportedIds(params.drafts);
  let remaining = Math.max(0, SERVICE_IMPORT_CUSTOM_LIMIT - params.customCount);

  return params.drafts.map((draft) => {
    if (draft.error) {
      return skip(draft, draft.error);
    }
    if (!draft.selected) {
      return skip(draft, 'Unchecked in preview.');
    }

    if (draft.importedId && conflictingIds.has(draft.importedId)) {
      return skip(draft, 'This imported id conflicts with another row in the file.');
    }
    if (draft.importedId) {
      const prior = seenImport.get(draft.importedId);
      if (prior != null) {
        return skip(draft, 'This imported id is repeated in the file.');
      }
      seenImport.set(draft.importedId, draft.sourceRow);
    }
    const fileKey = nameKey(draft.name, draft.propertyKind);
    if (conflictingNames.has(fileKey)) {
      return skip(draft, 'This name conflicts with another row in the file.');
    }
    const priorName = seenName.get(fileKey);
    if (priorName) {
      return skip(draft, 'This row is a duplicate of an earlier row in the file.');
    }
    seenName.set(fileKey, draft.sourceRow);

    if (draft.importedId) {
      const importedMatches = templatesByImport.get(draft.importedId) ?? [];
      if (importedMatches.length > 1) {
        return skip(draft, 'More than one job type already uses that imported id.');
      }
      if (importedMatches.length === 1) {
        return skip(
          draft,
          'That imported service is already in this workspace.',
          importedMatches[0]!.id,
        );
      }
    }

    const named = templatesByName.get(fileKey) ?? [];
    if (named.length > 1) {
      return skip(draft, 'More than one job type matches that name and property kind.');
    }

    const createOffer = supportedOffer(draft);
    if (named.length === 1) {
      const match = named[0]!;
      if (
        match.importedServiceId &&
        draft.importedId &&
        match.importedServiceId !== draft.importedId
      ) {
        return skip(draft, 'A different imported id already uses that service name.', match.id);
      }
      if (match.importedServiceId) {
        return skip(draft, 'That service is already in this workspace.', match.id);
      }
      const offerMatch = matchOffer(
        draft,
        match.id,
        params.source,
        offersByImport,
        offersByTemplate,
        offersByName,
      );
      if (offerMatch.ambiguous) {
        return skip(draft, offerMatch.reason, match.id);
      }
      return {
        draft,
        action: 'link',
        skipReason: null,
        matchedTemplateId: match.id,
        matchedOfferId: offerMatch.id,
        createJobType: false,
        createOffer: createOffer && !offerMatch.id,
      };
    }

    const offerOnlyMatch = matchOffer(
      draft,
      null,
      params.source,
      offersByImport,
      offersByTemplate,
      offersByName,
    );
    if (offerOnlyMatch.ambiguous) {
      return skip(draft, offerOnlyMatch.reason);
    }
    if (offerOnlyMatch.id && !params.customTypesEnabled) {
      return skip(
        draft,
        'That booking offer is already in this workspace.',
        null,
        offerOnlyMatch.id,
      );
    }

    if (!params.customTypesEnabled) {
      if (!createOffer) {
        return skip(draft, 'Custom job types need Pro. This row has no booking price to import.');
      }
      return {
        draft,
        action: 'offer_only',
        skipReason: null,
        matchedTemplateId: null,
        matchedOfferId: offerOnlyMatch.id,
        createJobType: false,
        createOffer: !offerOnlyMatch.id,
      };
    }

    if (remaining <= 0) {
      return skip(draft, 'Custom service type limit reached (50).');
    }
    remaining -= 1;
    return {
      draft,
      action: 'create',
      skipReason: null,
      matchedTemplateId: null,
      matchedOfferId: offerOnlyMatch.id,
      createJobType: true,
      createOffer: createOffer && !offerOnlyMatch.id,
    };
  });
}

function draftSignature(draft: ServiceImportDraft): string {
  return [
    draft.name.trim().toLowerCase(),
    draft.propertyKind,
    draft.pricingMethod,
    String(draft.amountCents ?? ''),
    String(draft.perSqftCents),
    String(draft.perBedroomCents),
    String(draft.perBathroomCents),
    String(draft.durationMinutes),
    draft.importedId ?? '',
  ].join('|');
}

function conflictingImportedIds(drafts: ServiceImportDraft[]): Set<string> {
  const groups = new Map<string, ServiceImportDraft[]>();
  for (const draft of drafts) {
    if (draft.error || !draft.selected || !draft.importedId) continue;
    const list = groups.get(draft.importedId) ?? [];
    list.push(draft);
    groups.set(draft.importedId, list);
  }
  const conflicts = new Set<string>();
  for (const [id, rows] of groups) {
    if (rows.length < 2) continue;
    const first = draftSignature(rows[0]!);
    if (rows.some((row) => draftSignature(row) !== first)) conflicts.add(id);
  }
  return conflicts;
}

function conflictingFileNames(drafts: ServiceImportDraft[]): Set<string> {
  const groups = new Map<string, ServiceImportDraft[]>();
  for (const draft of drafts) {
    if (draft.error || !draft.selected) continue;
    const key = nameKey(draft.name, draft.propertyKind);
    const list = groups.get(key) ?? [];
    list.push(draft);
    groups.set(key, list);
  }
  const conflicts = new Set<string>();
  for (const [key, rows] of groups) {
    if (rows.length < 2) continue;
    const first = draftSignature(rows[0]!);
    if (rows.some((row) => draftSignature(row) !== first)) conflicts.add(key);
  }
  return conflicts;
}

function matchOffer(
  draft: ServiceImportDraft,
  templateId: string | null,
  source: ServiceImportSource,
  offersByImport: Map<string, ExistingServiceOffer[]>,
  offersByTemplate: Map<string, ExistingServiceOffer[]>,
  offersByName: Map<string, ExistingServiceOffer[]>,
): { id: string | null; ambiguous: boolean; reason: string } {
  if (draft.importedId) {
    const imported = offersByImport.get(draft.importedId) ?? [];
    if (imported.length > 1) {
      return {
        id: null,
        ambiguous: true,
        reason: 'More than one booking offer uses that imported id.',
      };
    }
    if (imported.length === 1) return { id: imported[0]!.id, ambiguous: false, reason: '' };
  }
  if (templateId) {
    const linked = offersByTemplate.get(templateId) ?? [];
    if (linked.length > 1) {
      return {
        id: null,
        ambiguous: true,
        reason: 'More than one booking offer is linked to that job type.',
      };
    }
    if (linked.length === 1) return { id: linked[0]!.id, ambiguous: false, reason: '' };
  }
  const named =
    offersByName.get(`${draft.name.trim().toLowerCase()}::${offerAudience(draft.propertyKind)}`) ??
    [];
  if (named.length > 1) {
    return { id: null, ambiguous: true, reason: 'More than one booking offer matches that name.' };
  }
  if (named.length === 1) return { id: named[0]!.id, ambiguous: false, reason: '' };
  return { id: null, ambiguous: false, reason: '' };
}

function skip(
  draft: ServiceImportDraft,
  reason: string,
  matchedTemplateId: string | null = null,
  matchedOfferId: string | null = null,
): ServiceImportDisposition {
  return {
    draft: { ...draft, selected: false },
    action: 'skip',
    skipReason: reason,
    matchedTemplateId,
    matchedOfferId,
    createJobType: false,
    createOffer: false,
  };
}

export function serviceSkipReasonLabel(reason: string | null): string {
  return reason ?? 'Skipped';
}
