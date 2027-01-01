import { MicrophoneError, type Microphone } from '../audio/microphone.ts';
import { median } from '../core/median.ts';
import { KEYS, LOWEST_MIDI, NotePicker } from '../core/picker.ts';
import { noteName } from '../core/score.ts';
import { el } from './dom.ts';
import { Keyboard } from './keyboard.ts';

const SURE = 0.5;
const ENOUGH_NOTES = 5;

export interface Checked {
  cents: number | null;
  /** How loud the notes were, in dB. */
  noteLevel: number | null;
  microphone: string | null;
}

/**
 * Shows which notes the microphone is hearing, and measures the piano's pitch and loudness while it listens. Resolves with
 * what it learned, or null if it was closed without finishing.
 */
export async function soundCheck(dialog: HTMLDialogElement, mic: Microphone, known: Checked): Promise<Checked | null> {
  let cents = known.cents;
  let heard: number[] = [];
  const keyboard = new Keyboard().name();
  const names = el('p', { class: 'heard', role: 'status' }, 'Waiting for a note');
  const level = el('i');
  const loud = el('p', { class: 'note' }, 'Play a few notes one at a time: some low, some in the middle, some high. The sound never leaves this computer.');
  const pitch = el('p', { class: 'note' });
  const pick = el('select', { id: 'microphone', 'aria-label': 'Microphone' });
  const go = el('button', { class: 'primary', type: 'button', disabled: true }, 'Sounds right');
  const problem = el('p', { class: 'problem', role: 'alert' });
  const retry = el('button', { class: 'quiet', type: 'button', hidden: true, click: () => void listen(pick.value || undefined) }, 'Try again');

  dialog.replaceChildren(
    el('h2', { id: 'sound-check-title' }, 'Can the microphone hear your piano?'),
    loud,
    keyboard.element,
    names,
    el('div', { class: 'meter wide', 'aria-hidden': 'true' }, level),
    pitch,
    problem,
    retry,
    el('div', { class: 'row' }, el('label', { for: 'microphone' }, 'Microphone'), pick),
    el('div', { class: 'row end' }, el('button', { class: 'quiet', type: 'button', click: () => dialog.close('cancel') }, 'Cancel'), go),
  );
  dialog.returnValue = 'cancel';
  dialog.autofocus = true;
  dialog.showModal();
  go.addEventListener('click', () => dialog.close('ok'));

  const listen = async (device?: string) => {
    problem.textContent = '';
    retry.hidden = true;
    try {
      await mic.open(device);
    } catch (e) {
      problem.textContent = e instanceof MicrophoneError ? e.message : 'The microphone could not be started. Reload the page and try again.';
      retry.hidden = false;
      return;
    }
    if (!dialog.open) return;
    const devices = await mic.devices();
    pick.replaceChildren(...devices.map((d) => el('option', { value: d.deviceId, selected: d.deviceId === mic.deviceId }, d.label || 'Microphone')));
    let picker: NotePicker | null = null;
    const frames: Float32Array[] = [];
    const recent: string[] = [];
    heard = [];
    mic.listen(
      {
        onFrames({ onsets, levels }, secondsPerFrame) {
          picker ??= new NotePicker(secondsPerFrame);
          for (let i = 0; i + KEYS <= onsets.length; i += KEYS) {
            frames.push(levels.subarray(i, i + KEYS));
            for (const h of picker.push(onsets.subarray(i, i + KEYS))) {
              if (h.confidence < SURE) continue;
              keyboard.light(h.midi);
              recent.push(noteName(h.midi));
              heard.push(frames[Math.round(h.time / secondsPerFrame)]![h.midi - LOWEST_MIDI]!);
            }
          }
          if (recent.length) names.textContent = `Heard ${recent.slice(-8).join('  ')}`;
          if (heard.length >= ENOUGH_NOTES && go.disabled) {
            go.disabled = false;
            go.focus();
          }
        },
      },
      { cents: cents ?? 0, record: false },
    );
  };
  mic.onLevel = (peak) => {
    level.style.width = `${Math.min(100, (Math.log10(Math.max(peak, 0.001)) / 3 + 1) * 100)}%`;
    if (peak > 0.98) loud.textContent = 'That is loud enough to distort. Move the computer further from the piano if you can.';
  };
  mic.onPitch = (measured) => {
    if (measured == null) return;
    cents = measured;
    const off = Math.round(Math.abs(measured));
    pitch.textContent = off < 4 ? 'Your piano is at concert pitch.' : `Your piano is about ${off} cents ${measured < 0 ? 'flat' : 'sharp'} of concert pitch. SightSpeed will allow for that.`;
  };
  pick.addEventListener('change', () => void listen(pick.value));
  void listen(known.microphone ?? undefined);

  await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
  mic.onLevel = () => {};
  mic.onPitch = () => {};
  return dialog.returnValue === 'ok' ? { cents, noteLevel: heard.length ? median(heard) : null, microphone: mic.deviceId ?? null } : null;
}
