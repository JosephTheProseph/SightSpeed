import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-wasm';
import type { Range } from './mel.ts';
import { OnsetModel } from './onset-model.ts';
import { Pipeline } from './pipeline.ts';
import type { Block, FromWorker, ToWorker } from './protocol.ts';

/** Audio handed to the model at a time. Shorter means marks appear sooner; longer means less work. */
const CHUNK_SECONDS = 0.064;
const LONGEST_RECORDING_SECONDS = 600;
/** Sound from before a take that the model gets to hear first. */
const LEAD_IN_SECONDS = 1;

const page = self as unknown as { postMessage(m: FromWorker, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };

let model: OnsetModel | null = null;
let pipeline: Pipeline | null = null;
let rate = 48000;
let take = 0;
/** Samples of this take so far. */
let taken = 0;
let recording: Float32Array[] | null = null;
let recorded = 0;
/** Samples of this take that have been dropped from the start of the recording. */
let dropped = 0;
let waiting: Float32Array[] = [];
let waitingLength = 0;
/** The latest sound, whether or not a take is going on. */
let recent: Float32Array[] = [];
let recentLength = 0;
let without: Range | null = null;
let sinceLevel = 0;
let peak = 0;

page.onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case 'load':
        await load(data);
        page.postMessage({ type: 'ready' });
        break;
      case 'connect':
        rate = data.rate;
        recent = [];
        recentLength = 0;
        data.port.onmessage = (e: MessageEvent<Block>) => receive(e.data);
        break;
      case 'restart':
        take++;
        taken = 0;
        waiting = [];
        waitingLength = 0;
        recorded = 0;
        dropped = 0;
        recording = data.record ? [] : null;
        pipeline = new Pipeline(model!, rate, data.cents, join(recent, recentLength), without);
        break;
      case 'leave out':
        without = data.range;
        // The last of a sound can still be in the room after it has been switched off.
        if (without) pipeline?.leaveOut(without);
        break;
      case 'forget':
        while (recording?.length && dropped + recording[0]!.length < data.before * rate) {
          const block = recording.shift()!.length;
          dropped += block;
          recorded -= block;
        }
        break;
      case 'finish':
        finish();
        break;
    }
  } catch (e) {
    page.postMessage({ type: 'failed', message: e instanceof Error ? e.message : String(e) });
  }
};

async function load({ model: file, wasm }: Extract<ToWorker, { type: 'load' }>): Promise<void> {
  // The page has already downloaded the one binary needed, so hand it over instead of letting the library look for it.
  self.fetch = async () => new Response(wasm, { headers: { 'Content-Type': 'application/wasm' } });
  tf.env().set('WASM_HAS_SIMD_SUPPORT', true);
  tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false);
  if (!(await tf.setBackend('wasm'))) throw new Error('This browser can’t run the note detector.');
  await tf.ready();
  model = new OnsetModel(file);
}

function receive({ samples, end }: Block): void {
  for (const x of samples) peak = Math.max(peak, Math.abs(x));
  sinceLevel += samples.length;
  if (sinceLevel >= rate / 20) {
    page.postMessage({ type: 'level', peak });
    peak = 0;
    sinceLevel = 0;
  }
  recent.push(samples);
  recentLength += samples.length;
  while (recentLength - recent[0]!.length > LEAD_IN_SECONDS * rate) recentLength -= recent.shift()!.length;
  if (!pipeline) return;
  taken += samples.length;
  if (recording && recorded < LONGEST_RECORDING_SECONDS * rate) {
    recording.push(samples);
    recorded += samples.length;
  }
  waiting.push(samples);
  waitingLength += samples.length;
  if (waitingLength < CHUNK_SECONDS * rate) return;
  const block = join(waiting, waitingLength);
  waiting = [];
  waitingLength = 0;
  const frames = pipeline.process(block);
  if (frames.onsets.length) page.postMessage({ type: 'frames', take, began: end - taken / rate, secondsPerFrame: pipeline.secondsPerFrame, ...frames }, [frames.onsets.buffer, frames.rises.buffer, frames.levels.buffer]);
  page.postMessage({ type: 'pitch', take, cents: pipeline.cents });
}

function finish(): void {
  pipeline = null;
  const samples = join(recording ?? [], recording ? recorded : 0);
  recording = null;
  page.postMessage({ type: 'recording', take, rate, samples, from: dropped / rate }, [samples.buffer]);
}

function join(parts: readonly Float32Array[], length: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
