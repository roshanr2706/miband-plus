import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { type CopyDict, type Lang, useCopy } from '../../lib/i18n';
import type { LocalApiAdapter } from '../../lib/localAdapter';

const ERRORS: Record<string, keyof CopyDict> = {
  backup_invalid: 'backupInvalid',
  backup_newer: 'backupNewer',
  backup_account: 'backupOtherAccount',
};

/** Saves everything on the phone to one file, and fills it back in. */
export function BackupCard({
  lang,
  adapter,
  disabled,
  onRestored,
}: {
  lang: Lang;
  adapter: Pick<LocalApiAdapter, 'saveBackup' | 'restoreBackup'>;
  disabled: boolean;
  onRestored: () => void;
}) {
  const t = useCopy(lang);
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  const run = async (work: () => Promise<string | null>, failed: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await work();
      if (text) setMessage({ text, failed: false });
    } catch (err) {
      const key = ERRORS[(err as Error).message];
      setMessage({ text: key ? String(t[key]) : failed, failed: true });
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => ((await adapter.saveBackup?.()) ? t.backupSaved : null), t.backupSaveFailed);

  const restore = (file: File) =>
    run(async () => {
      const added = (await adapter.restoreBackup?.(file)) ?? 0;
      onRestored();
      return t.backupRestored.replace('{n}', added.toLocaleString(lang));
    }, t.backupRestoreFailed);

  const button =
    'flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-surface-mid py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-zinc-800';

  return (
    <section className="rounded-2xl bg-surface-low p-4 md:p-5">
      <h3 className="section-title">{t.backupTitle}</h3>
      <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">{t.backupHint}</p>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy || disabled} onClick={() => void save()} className={button}>
          <Download className="h-3.5 w-3.5" />
          {t.backupSave}
        </button>
        <button
          type="button"
          disabled={busy || disabled}
          onClick={() => picker.current?.click()}
          className={button}
        >
          <Upload className="h-3.5 w-3.5" />
          {t.backupRestore}
        </button>
        {/* No file type filter: Android file pickers grey out .gz files for some of them. */}
        <input
          ref={picker}
          type="file"
          className="hidden"
          aria-label={t.backupRestore}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void restore(file);
          }}
        />
      </div>
      {message && (
        <p
          role="status"
          className={`mt-2 text-xs ${message.failed ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
