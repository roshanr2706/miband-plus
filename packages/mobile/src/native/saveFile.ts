import { Capacitor, registerPlugin } from '@capacitor/core';

interface PulseFilesPlugin {
  /** Writes the bytes to a private temporary file; `save` then copies them where the user picks. */
  stage(options: { data: string }): Promise<void>;
  save(options: { name: string }): Promise<{ saved: boolean }>;
}

const PulseFiles = registerPlugin<PulseFilesPlugin>('PulseFiles');

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
    reader.readAsDataURL(blob);
  });
}

/** Lets the user choose where to keep a file. False when they close the picker without choosing. */
export async function saveFile(blob: Blob, name: string): Promise<boolean> {
  if (Capacitor.getPlatform() === 'android') {
    await PulseFiles.stage({ data: await toBase64(blob) });
    return (await PulseFiles.save({ name })).saved;
  }
  const file = new File([blob], name, { type: 'application/gzip' });
  if (Capacitor.isNativePlatform()) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return false;
      throw err;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
