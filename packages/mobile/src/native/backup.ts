import type { UserProfileSettings } from '@miband-pulse/core';
import { storedUserProfile } from '@miband-pulse/core';
import type { CapacitorSqliteHealthStore, MobileHealthStore } from './sqliteStore';

export type BackupValue = string | number | null;
export type BackupTables = Record<string, { columns: string[]; rows: BackupValue[][] }>;

/** A store whose tables can be saved to a file and read back (the phone's SQLite database). */
export type BackupStore = MobileHealthStore &
  Pick<CapacitorSqliteHealthStore, 'dumpTables' | 'restoreTables'>;

/** The file never holds the Xiaomi sign-in; `account` only tells two people's backups apart. */
interface BackupFile {
  app: 'miband-plus';
  version: number;
  createdAt: string;
  account: string | null;
  profile: Partial<UserProfileSettings>;
  tables: BackupTables;
}

const BACKUP_VERSION = 1;

/** `code` is what the screen translates. */
export class BackupError extends Error {
  constructor(readonly code: 'backup_invalid' | 'backup_newer' | 'backup_account') {
    super(code);
  }
}

export function canBackUp(store: MobileHealthStore): store is BackupStore {
  return 'dumpTables' in store && 'restoreTables' in store;
}

async function accountTag(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`miband-plus:${userId}`));
  return [...new Uint8Array(hash).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const pipe = (data: Blob, through: ReadableWritablePair<Uint8Array, BufferSource>) =>
  new Response(data.stream().pipeThrough(through));

export async function buildBackup(store: BackupStore, now = new Date()): Promise<Blob> {
  const file: BackupFile = {
    app: 'miband-plus',
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    account: await accountTag(await store.getLastMiUserId()),
    profile: storedUserProfile(await store.getUserProfile()),
    tables: await store.dumpTables(),
  };
  return pipe(new Blob([JSON.stringify(file)]), new CompressionStream('gzip')).blob();
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isValue = (v: unknown): v is BackupValue =>
  v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));

function isTables(v: unknown): v is BackupTables {
  return (
    isObject(v) &&
    Object.values(v).every((t) => {
      if (!isObject(t) || !Array.isArray(t.columns) || !Array.isArray(t.rows)) return false;
      const width = t.columns.length;
      return (
        t.columns.every((c) => typeof c === 'string') &&
        t.rows.every((r) => Array.isArray(r) && r.length === width && r.every(isValue))
      );
    })
  );
}

async function readBackup(data: Blob): Promise<BackupFile> {
  let parsed: unknown;
  try {
    const head = new Uint8Array(await data.slice(0, 2).arrayBuffer());
    const zipped = head[0] === 0x1f && head[1] === 0x8b;
    parsed = JSON.parse(
      await (zipped ? pipe(data, new DecompressionStream('gzip')).text() : data.text()),
    );
  } catch {
    throw new BackupError('backup_invalid');
  }
  if (!isObject(parsed) || parsed.app !== 'miband-plus' || typeof parsed.version !== 'number') {
    throw new BackupError('backup_invalid');
  }
  if (parsed.version > BACKUP_VERSION) throw new BackupError('backup_newer');
  if (!isObject(parsed.profile) || !isTables(parsed.tables)) throw new BackupError('backup_invalid');
  return parsed as unknown as BackupFile;
}

/**
 * Fills in what the phone does not have and never replaces an entry that is already there. Settings
 * are taken from the backup. Returns how many entries were added.
 */
export async function restoreBackup(store: BackupStore, data: Blob): Promise<number> {
  const file = await readBackup(data);
  const mine = await accountTag(await store.getLastMiUserId());
  if (mine && file.account && mine !== file.account) throw new BackupError('backup_account');
  const added = await store.restoreTables(file.tables);
  await store.saveUserProfile(file.profile);
  return added;
}

export function backupFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `miband-plus-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json.gz`;
}
