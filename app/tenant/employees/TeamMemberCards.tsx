import Image from 'next/image';
import Link from 'next/link';
import { StatusPill } from '@/components/ui/StatusPill';
import type { TenantRole } from '@/lib/auth/types';
import { teamMemberStatusLabel, teamRoleLabel } from '@/lib/tenant/teamMemberDisplay';
import { TeamMemberManageMenu } from './TeamMemberManageMenu';
import styles from './employees.module.scss';

export type TeamMemberCardModel = {
  id: string;
  userId: string;
  role: TenantRole;
  roleLabel?: string;
  isActive: boolean;
  displayName: string;
  avatarUrl: string | null;
  email: string | null;
  isSelf: boolean;
  canEdit: boolean;
};

function initialsFrom(name: string, fallbackId: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  if (parts.length === 1 && parts[0]!.length >= 2) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }
  return fallbackId.slice(0, 2).toUpperCase();
}

export function TeamMemberCards({ members }: { members: TeamMemberCardModel[] }) {
  return (
    <ul className={styles.mobileList}>
      {members.map((member) => (
        <li key={member.id} className={styles.memberCard}>
          <div className={styles.memberCardTop}>
            <div className={styles.avatar}>
              {member.avatarUrl ? (
                <Image
                  src={member.avatarUrl}
                  alt=""
                  width={40}
                  height={40}
                  className={styles.avatarImg}
                />
              ) : (
                <span className={styles.avatarFallback} aria-hidden>
                  {initialsFrom(member.displayName, member.userId)}
                </span>
              )}
            </div>
            <div className={styles.memberCardCopy}>
              {member.canEdit ? (
                <Link href={`/employees/${member.userId}`} className={styles.memberNameLink}>
                  <p className={styles.memberName}>
                    {member.displayName}
                    {member.isSelf ? <span className={styles.youBadge}>You</span> : null}
                  </p>
                </Link>
              ) : (
                <p className={styles.memberName}>
                  {member.displayName}
                  {member.isSelf ? <span className={styles.youBadge}>You</span> : null}
                </p>
              )}
              {member.email ? (
                <p className={styles.memberEmail}>{member.email}</p>
              ) : (
                <p className={styles.memberEmailMuted}>No email on file</p>
              )}
            </div>
          </div>
          <dl className={styles.memberCardMeta}>
            <div className={styles.memberCardMetaItem}>
              <dt>Role</dt>
              <dd>{member.roleLabel ?? teamRoleLabel(member.role)}</dd>
            </div>
            <div className={styles.memberCardMetaItem}>
              <dt>Status</dt>
              <dd>
                <StatusPill
                  tone={member.isActive ? 'success' : 'warning'}
                  icon={<span className={styles.statusDot} aria-hidden />}
                >
                  {teamMemberStatusLabel(member.isActive)}
                </StatusPill>
              </dd>
            </div>
          </dl>
          <div className={styles.memberCardActions}>
            <TeamMemberManageMenu
              memberUserId={member.userId}
              canEdit={member.canEdit}
              isSelf={member.isSelf}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
