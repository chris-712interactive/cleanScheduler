'use client';

import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import styles from './schedule.module.scss';

export type ScheduleDayHelper = {
  id: string;
  label: string;
  content: ReactNode;
  /** When false, hide the tab unless that helper is already open. Keep the panel mounted. */
  available?: boolean;
};

export function ScheduleDayHelpers({ helpers }: { helpers: ScheduleDayHelper[] }) {
  const baseId = useId();
  const [openId, setOpenId] = useState<string | null>(null);
  const tabHelpers = helpers.filter((helper) => helper.available !== false || openId === helper.id);

  if (tabHelpers.length === 0) return null;

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    const last = tabHelpers.length - 1;
    let next = index;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = last;
    const nextHelper = tabHelpers[next];
    if (!nextHelper) return;
    const tab = document.getElementById(`${baseId}-tab-${nextHelper.id}`);
    tab?.focus();
  };

  return (
    <div className={styles.scheduleDayHelpers}>
      <div className={styles.scheduleDayHelperTabs} role="tablist" aria-label="Day helpers">
        {tabHelpers.map((helper, index) => {
          const selected = openId === helper.id;
          return (
            <button
              key={helper.id}
              id={`${baseId}-tab-${helper.id}`}
              type="button"
              role="tab"
              className={styles.scheduleDayHelperTab}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${helper.id}`}
              tabIndex={selected || (openId == null && index === 0) ? 0 : -1}
              onClick={() => setOpenId((current) => (current === helper.id ? null : helper.id))}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              {helper.label}
            </button>
          );
        })}
      </div>
      {helpers.map((helper) => {
        const selected = openId === helper.id;
        return (
          <div
            key={helper.id}
            id={`${baseId}-panel-${helper.id}`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${helper.id}`}
            hidden={!selected}
            className={styles.scheduleDayHelperPanel}
          >
            {helper.content}
          </div>
        );
      })}
    </div>
  );
}
