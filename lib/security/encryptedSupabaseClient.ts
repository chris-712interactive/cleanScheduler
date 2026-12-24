import {
  decryptRpcResult,
  decryptTableRead,
  encryptRpcArgs,
  encryptTableWrite,
  phoneLookupFilter,
} from '@/lib/security/columnEncryption';
import { encryptedColumn } from '@/lib/security/columnEncryptionFields';

type AnyFn = (...args: unknown[]) => unknown;

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

function decryptResult(table: string, result: unknown, rpc: boolean): unknown {
  if (!result || typeof result !== 'object') return result;
  const row = result as { data?: unknown; error?: unknown };
  if (!('data' in row) || row.error) return result;
  return {
    ...row,
    data: rpc ? decryptRpcResult(row.data, table) : decryptTableRead(table, row.data),
  };
}

function wrapBuilder(builder: object, table: string, rpc = false): object {
  return new Proxy(builder, {
    get(target, prop, receiver) {
      if (prop === 'then') {
        const then = Reflect.get(target, prop, receiver) as AnyFn | undefined;
        if (typeof then !== 'function') return then;
        return (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
          then.call(
            target,
            (result: unknown) => resolve(decryptResult(table, result, rpc)),
            reject,
          );
      }

      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;

      if (prop === 'insert' || prop === 'upsert' || prop === 'update') {
        return (values: unknown, options?: unknown) => {
          const encrypted = encryptTableWrite(table, values);
          const next =
            options === undefined
              ? (value as AnyFn).call(target, encrypted)
              : (value as AnyFn).call(target, encrypted, options);
          return next && typeof next === 'object' ? wrapBuilder(next, table, rpc) : next;
        };
      }

      if (prop === 'eq' || prop === 'in') {
        return (column: unknown, filterValue: unknown, ...rest: unknown[]) => {
          if (typeof column === 'string') {
            const nested = column.includes('.') ? column.split('.') : null;
            const filterTable = nested ? nested[0]! : table;
            const filterColumn = nested ? nested[nested.length - 1]! : column;
            const phones =
              prop === 'eq' && typeof filterValue === 'string'
                ? [filterValue]
                : prop === 'in' && Array.isArray(filterValue)
                  ? filterValue.filter((item): item is string => typeof item === 'string')
                  : null;
            const orClause =
              phones && encryptedColumn(filterTable, filterColumn)?.hashColumn
                ? phoneLookupFilter(filterTable, filterColumn, phones)
                : null;
            if (orClause) {
              const orFn = Reflect.get(target, 'or', receiver) as AnyFn;
              const nestedOr = nested
                ? orClause
                    .split(',')
                    .map((part) => `${nested.slice(0, -1).join('.')}.${part}`)
                    .join(',')
                : orClause;
              // Nested embed filters cannot use a parent or() reliably. Fall through
              // to the original filter when the column is qualified; call sites that
              // match nested identity phones also query the hash via or() themselves.
              if (!nested) {
                const next = orFn.call(target, nestedOr);
                return next && typeof next === 'object' ? wrapBuilder(next, table, rpc) : next;
              }
            }
          }
          const next = (value as AnyFn).call(target, column, filterValue, ...rest);
          return next && typeof next === 'object' ? wrapBuilder(next, table, rpc) : next;
        };
      }

      return (...args: unknown[]) => {
        const next = (value as AnyFn).apply(target, args);
        if (
          next &&
          typeof next === 'object' &&
          (isThenable(next) || 'select' in next || 'eq' in next)
        ) {
          return wrapBuilder(next, table, rpc);
        }
        return next;
      };
    },
  });
}

/** Encrypt phone and note writes, and decrypt those columns on read. */
export function withColumnEncryption<T extends object>(client: T): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'from') {
        const from = Reflect.get(target, prop, receiver) as AnyFn;
        return (table: string) => {
          const builder = from.call(target, table);
          return builder && typeof builder === 'object' ? wrapBuilder(builder, table) : builder;
        };
      }
      if (prop === 'rpc') {
        const rpc = Reflect.get(target, prop, receiver) as AnyFn;
        return (fn: string, args?: unknown, options?: unknown) => {
          const encrypted = args === undefined ? args : encryptRpcArgs(fn, args);
          const next =
            options === undefined
              ? args === undefined
                ? rpc.call(target, fn)
                : rpc.call(target, fn, encrypted)
              : rpc.call(target, fn, encrypted, options);
          if (next && typeof next === 'object') return wrapBuilder(next, '', true);
          return next;
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as T;
}
