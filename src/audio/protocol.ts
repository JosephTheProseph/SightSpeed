import type { Range } from './mel.ts';
import type { ModelFile } from './onset-model.ts';
import type { Frames } from './pipeline.ts';

export interface Recording {
  rate: number;
  samples: Float32Array;
  /** Where in the take the recording begins, in seconds. */
  from: number;
}

/** Sound from the microphone. It ends at this moment by the clock of the page's sound, in seconds. */
export interface Block {
  samples: Float32Array;
  end: number;
}

/** Messages from the page to the listening worker. */
export type ToWorker =
  | { type: 'load'; model: ModelFile; wasm: ArrayBuffer }
  /** Raw microphone samples arrive on `port`, as a Block at a time. */
  | { type: 'connect'; port: MessagePort; rate: number }
  /** Forget the past and count time from now. `cents` is how far the piano is from A440. */
  | { type: 'restart'; cents: number; record: boolean }
  /** Stop listening to a range of pitches. With null, the next take hears all of them again. */
  | { type: 'leave out'; range: Range | null }
  /** Drop what was recorded before this time in the take. */
  | { type: 'forget'; before: number }
  /** Answered with whatever was recorded. */
  | { type: 'finish' };

/** Messages from the listening worker to the page. */
export type FromWorker =
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  /** `take` counts restarts, so late messages can be dropped. It `began` at that moment by the clock of the page's sound. */
  | ({ type: 'frames'; take: number; began: number; secondsPerFrame: number } & Frames)
  | { type: 'level'; peak: number }
  | { type: 'pitch'; take: number; cents: number | null }
  | ({ type: 'recording'; take: number } & Recording);
