import type { WeightEntry } from './onset-model.ts';

/** Messages from the page to the listening worker. */
export type ToWorker =
  | { type: 'load'; entries: WeightEntry[]; weights: ArrayBuffer; wasm: ArrayBuffer }
  /** Raw microphone samples arrive on `port` as Float32Array blocks. */
  | { type: 'connect'; port: MessagePort; rate: number }
  /** Forget the past and count time from now. `cents` is how far the piano is from A440. */
  | { type: 'restart'; cents: number; record: boolean }
  | { type: 'finish' };

/** Messages from the listening worker to the page. */
export type FromWorker =
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  /** `frames` holds 88 probabilities per frame; `take` counts restarts, so late messages can be dropped. */
  | { type: 'frames'; take: number; first: number; secondsPerFrame: number; frames: Float32Array }
  | { type: 'level'; peak: number }
  | { type: 'pitch'; take: number; cents: number | null }
  | { type: 'recording'; take: number; rate: number; samples: Float32Array };
