'use client';

import { useActionState, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useFeedbackToast } from '@/components/ui/FeedbackToast';
import { StatusPill } from '@/components/ui/StatusPill';
import { SAVED_CREW_COLORS, SAVED_CREW_COLOR_LABEL } from '@/lib/crews/savedCrews';
import type { SavedCrewPerson, SavedCrewRecord } from '@/lib/crews/loadSavedCrews';
import {
  createSavedCrewAction,
  setSavedCrewActiveAction,
  setSavedCrewMembersAction,
  updateSavedCrewAction,
  type SavedCrewActionState,
} from './actions';
import styles from './crews-settings.module.scss';

const initialState: SavedCrewActionState = {};

function ColorField({ id, defaultValue }: { id: string; defaultValue: string }) {
  return (
    <label className={styles.field} htmlFor={id}>
      <span className={styles.fieldLabel}>Color</span>
      <select id={id} name="color" className={styles.select} defaultValue={defaultValue}>
        <option value="none">No color</option>
        {SAVED_CREW_COLORS.map((color) => (
          <option key={color} value={color}>
            {SAVED_CREW_COLOR_LABEL[color]}
          </option>
        ))}
      </select>
    </label>
  );
}

function MemberChecks({
  people,
  selected,
  legend,
}: {
  people: SavedCrewPerson[];
  selected: Set<string>;
  legend: string;
}) {
  if (people.length === 0) {
    return <p className={styles.empty}>Add people under Team before you can put them on a crew.</p>;
  }
  return (
    <fieldset className={styles.members}>
      <legend className={styles.fieldLabel}>{legend}</legend>
      <ul className={styles.memberList}>
        {people.map((person) => (
          <li key={person.membershipId}>
            <label className={styles.memberLabel}>
              <input
                type="checkbox"
                name="membership_id"
                value={person.membershipId}
                defaultChecked={selected.has(person.membershipId)}
              />
              <span>{person.label}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function CrewCard({
  tenantSlug,
  crew,
  people,
  canEdit,
}: {
  tenantSlug: string;
  crew: SavedCrewRecord;
  people: SavedCrewPerson[];
  canEdit: boolean;
}) {
  const [detailState, detailAction, detailPending] = useActionState(
    updateSavedCrewAction,
    initialState,
  );
  const [memberState, memberAction, memberPending] = useActionState(
    setSavedCrewMembersAction,
    initialState,
  );
  const [activeState, activeAction, activePending] = useActionState(
    setSavedCrewActiveAction,
    initialState,
  );
  useFeedbackToast([
    {
      error: detailState.error,
      success: detailState.success,
      successMessage: 'Crew saved.',
      pending: detailPending,
    },
    {
      error: memberState.error,
      success: memberState.success,
      successMessage: 'Crew members saved.',
      pending: memberPending,
    },
    {
      error: activeState.error,
      success: activeState.success,
      successMessage: crew.isActive ? 'Crew archived.' : 'Crew restored.',
      pending: activePending,
    },
  ]);

  const selected = new Set(crew.members.map((member) => member.membershipId));

  return (
    <article className={styles.card} aria-label={crew.name}>
      <header className={styles.cardHeader}>
        <h2 className={styles.cardTitle}>
          <span className={styles.swatch} data-color={crew.color ?? 'none'} aria-hidden />
          {crew.name}
        </h2>
        {crew.isActive ? null : <StatusPill tone="neutral">Archived</StatusPill>}
      </header>

      {crew.isActive && canEdit ? (
        <>
          <form action={detailAction} className={styles.form}>
            <input type="hidden" name="tenant_slug" value={tenantSlug} />
            <input type="hidden" name="crew_id" value={crew.id} />
            <label className={styles.field} htmlFor={`crew-name-${crew.id}`}>
              <span className={styles.fieldLabel}>Name</span>
              <input
                id={`crew-name-${crew.id}`}
                name="name"
                className={styles.input}
                defaultValue={crew.name}
                maxLength={80}
                required
              />
            </label>
            <ColorField id={`crew-color-${crew.id}`} defaultValue={crew.color ?? 'none'} />
            <Button type="submit" variant="secondary" loading={detailPending}>
              Save name and color
            </Button>
          </form>

          <form action={memberAction} className={styles.form}>
            <input type="hidden" name="tenant_slug" value={tenantSlug} />
            <input type="hidden" name="crew_id" value={crew.id} />
            <MemberChecks people={people} selected={selected} legend="Members" />
            <Button type="submit" loading={memberPending}>
              Save members
            </Button>
          </form>
        </>
      ) : (
        <p className={styles.memberSummary}>
          {crew.members.length > 0
            ? crew.members.map((member) => member.label).join(', ')
            : 'No active members.'}
        </p>
      )}

      {canEdit ? (
        <form action={activeAction}>
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <input type="hidden" name="crew_id" value={crew.id} />
          <input type="hidden" name="is_active" value={crew.isActive ? 'false' : 'true'} />
          <Button
            type="submit"
            variant={crew.isActive ? 'ghost' : 'secondary'}
            loading={activePending}
          >
            {crew.isActive ? 'Archive crew' : 'Restore crew'}
          </Button>
        </form>
      ) : null}
    </article>
  );
}

export function SavedCrewsPanel({
  tenantSlug,
  canEdit,
  crews,
  people,
}: {
  tenantSlug: string;
  canEdit: boolean;
  crews: SavedCrewRecord[];
  people: SavedCrewPerson[];
}) {
  const [createState, createAction, createPending] = useActionState(
    createSavedCrewAction,
    initialState,
  );
  useFeedbackToast({
    error: createState.error,
    success: createState.success,
    successMessage: 'Crew saved.',
    pending: createPending,
  });
  const [formKey, setFormKey] = useState(0);
  useEffect(() => {
    if (createState.success) setFormKey((key) => key + 1);
  }, [createState.success]);

  const active = crews.filter((crew) => crew.isActive);
  const archived = crews.filter((crew) => !crew.isActive);

  return (
    <div className={styles.stack}>
      <p className={styles.lead}>
        Name a crew, such as Team A with Maria and Jo. Assigning that crew on a visit copies the
        people who are on it today. Editing the crew later does not change visits already assigned.
      </p>

      {canEdit ? (
        <form key={formKey} action={createAction} className={styles.card}>
          <h2 className={styles.cardTitle}>New crew</h2>
          <input type="hidden" name="tenant_slug" value={tenantSlug} />
          <label className={styles.field} htmlFor="new-crew-name">
            <span className={styles.fieldLabel}>Name</span>
            <input
              id="new-crew-name"
              name="name"
              className={styles.input}
              maxLength={80}
              placeholder="Team A"
              required
            />
          </label>
          <ColorField id="new-crew-color" defaultValue="teal" />
          <MemberChecks people={people} selected={new Set()} legend="Members" />
          <Button type="submit" loading={createPending}>
            Save crew
          </Button>
        </form>
      ) : (
        <p className={styles.notice} role="status">
          You can view saved crews here. Only owners and admins can make changes.
        </p>
      )}

      <section aria-label="Active crews" className={styles.list}>
        {active.length === 0 ? <p className={styles.empty}>No active crews yet.</p> : null}
        {active.map((crew) => (
          <CrewCard
            key={crew.id}
            tenantSlug={tenantSlug}
            crew={crew}
            people={people}
            canEdit={canEdit}
          />
        ))}
      </section>

      {archived.length > 0 ? (
        <section aria-label="Archived crews" className={styles.list}>
          <h2 className={styles.sectionTitle}>Archived</h2>
          {archived.map((crew) => (
            <CrewCard
              key={crew.id}
              tenantSlug={tenantSlug}
              crew={crew}
              people={people}
              canEdit={canEdit}
            />
          ))}
        </section>
      ) : null}
    </div>
  );
}
