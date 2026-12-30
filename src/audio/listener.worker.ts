import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-wasm';
import { OnsetModel } from './onset-model.ts';
import { Pipeline } from './pipeline.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

/** Audio handed to the model at a time. Shorter means marks appear sooner; longer means less work. */
const CHUNK_SECONDS = 0.064;
const LONGEST_RECORDING_SECONDS = 600;

const page = self as unknown as { postMessage(m: FromWorker, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };

let model: OnsetModel | null = null;
let pipeline: Pipeline | null = null;
let rate = 48000;
let take = 0;
let recording: Float32Array[] | null = null;
let recorded = 0;
let waiting: Float32Array[] = [];
let waitingLength = 0;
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
        data.port.onmessage = (e: MessageEvent<Float32Array>) => receive(e.data);
        break;
      case 'restart':
        take++;
        waiting = [];
        waitingLength = 0;
        recorded = 0;
        recording = data.record ? [] : null;
        pipeline = new Pipeline(model!, rate, data.cents);
        break;
      case 'finish':
        finish();
        break;
    }
  } catch (e) {
    page.postMessage({ type: 'failed', message: e instanceof Error ? e.message : String(e) });
  }
};

async function load({ entries, weights, wasm }: Extract<ToWorker, { type: 'load' }>): Promise<void> {
  // The page has already downloaded the one binary needed, so hand it over instead of letting the library look for it.
  self.fetch = async () => new Response(wasm, { headers: { 'Content-Type': 'application/wasm' } });
  tf.env().set('WASM_HAS_SIMD_SUPPORT', true);
  tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false);
  if (!(await tf.setBackend('wasm'))) throw new Error('This browser can’t run the note detector.');
  await tf.ready();
  model = new OnsetModel(entries, weights);
}

function receive(samples: Float32Array): void {
  for (const x of samples) peak = Math.max(peak, Math.abs(x));
  sinceLevel += samples.length;
  if (sinceLevel >= rate / 20) {
    page.postMessage({ type: 'level', peak });
    peak = 0;
    sinceLevel = 0;
  }
  if (!pipeline) return;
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
  const first = pipeline.frames;
  const frames = pipeline.process(block);
  if (frames.length) page.postMessage({ type: 'frames', take, first, secondsPerFrame: pipeline.secondsPerFrame, frames }, [frames.buffer]);
  page.postMessage({ type: 'pitch', take, cents: pipeline.cents });
}

function finish(): void {
  pipeline = null;
  if (!recording) return;
  const samples = join(recording, recorded);
  recording = null;
  page.postMessage({ type: 'recording', take, rate, samples }, [samples.buffer]);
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
