import { strToU8, zipSync } from 'fflate';
import { toWav } from './audio/wav.ts';
import type { Recording } from './audio/protocol.ts';

interface Host {
  use(name: 'downloads'): Promise<{ save(file: { filename: string; data: Blob }): Promise<unknown> } | null>;
}

/** Saves a take with everything that was made of it, so that a wrongly marked note can be traced afterwards. */
export async function saveTake(name: string, recording: Recording, details: object): Promise<void> {
  const files = {
    'take.wav': new Uint8Array(await toWav(recording).arrayBuffer()),
    'take.json': strToU8(JSON.stringify({ recordedFrom: recording.from, ...details }, null, 1)),
  };
  const filename = `${name}.zip`;
  const data = new Blob([zipSync(files, { level: 1 })], { type: 'application/zip' });
  // A page shown inside Claude can't start a download itself, so it asks Claude to.
  const host = (globalThis as { claude?: Host }).claude;
  const downloads = await host?.use('downloads');
  if (downloads) {
    await downloads.save({ filename, data }).catch(() => {});
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(data);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
