import { type ChangeEvent, type ReactNode } from 'react';
import styles from './checklistLines.module.scss';

export function ChecklistLinesEditor({
  id,
  label,
  hint,
  name = 'checklist_lines',
  defaultValue,
  value,
  onValueChange,
  placeholder,
  canEdit,
  pending = false,
  items,
  emptyText,
  rows = 5,
  submit,
}: {
  id: string;
  label: string;
  hint: string;
  name?: string;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  canEdit: boolean;
  pending?: boolean;
  items: { id: string; label: string }[];
  emptyText: string;
  rows?: number;
  submit?: ReactNode;
}) {
  return (
    <div className={styles.field}>
      <div className={styles.copy}>
        <label className={styles.label} htmlFor={id}>
          {label}
        </label>
        <span className={styles.hint}>{hint}</span>
      </div>
      {canEdit ? (
        <>
          <textarea
            id={id}
            className={styles.textarea}
            name={name}
            rows={rows}
            {...(value === undefined
              ? { defaultValue }
              : {
                  value,
                  onChange: (event: ChangeEvent<HTMLTextAreaElement>) =>
                    onValueChange?.(event.target.value),
                })}
            placeholder={placeholder}
            disabled={pending}
          />
          {submit}
        </>
      ) : items.length ? (
        <ul className={styles.readonly}>
          {items.map((item) => (
            <li key={item.id}>{item.label}</li>
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>{emptyText}</p>
      )}
    </div>
  );
}
