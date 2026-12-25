'use client';

import Link from 'next/link';
import { ChevronDown, Plus } from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Button } from '@/components/ui/Button';
import styles from './schedule.module.scss';

const MORE_LINKS = [
  { href: '/schedule/time-off-requests', label: 'Time off requests' },
  { href: '/schedule/hours-requests', label: 'Hour changes' },
  { href: '/schedule/recurring', label: 'Recurring visits' },
  { href: '/schedule/starts', label: 'Start locations' },
  { href: '/schedule/drive-time', label: 'Drive time' },
  { href: '/schedule/new?purpose=consultation', label: 'Schedule consultation' },
] as const;

export function ScheduleHeaderActions({
  dateKey,
  showDayMap,
}: {
  dateKey: string;
  showDayMap: boolean;
}) {
  return (
    <div className={styles.scheduleHeaderActions}>
      <Button
        as="a"
        href="/schedule/new"
        variant="primary"
        iconLeft={<Plus size={18} aria-hidden />}
      >
        New appointment
      </Button>
      {showDayMap ? (
        <Button as="a" href={`/schedule/map?date=${dateKey}`} variant="secondary">
          Day map
        </Button>
      ) : null}
      <Button as="a" href={`/schedule/fill?date=${dateKey}`} variant="secondary">
        Fill schedule
      </Button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            type="button"
            variant="secondary"
            iconRight={<ChevronDown size={16} aria-hidden />}
            aria-label="More schedule actions"
            aria-haspopup="menu"
          >
            More
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className={styles.scheduleMoreMenu}
            sideOffset={6}
            align="end"
            collisionPadding={8}
          >
            {MORE_LINKS.map((item) => (
              <DropdownMenu.Item key={item.href} asChild className={styles.scheduleMoreItem}>
                <Link href={item.href} className={styles.scheduleMoreLink}>
                  {item.label}
                </Link>
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
