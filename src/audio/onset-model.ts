import * as tf from '@tensorflow/tfjs-core';
import { KEYS } from '../core/picker.ts';
import { MELS } from './mel.ts';

/** Frames of context the convolutions need on each side. */
export const CONTEXT = 3;
const UNITS = 384;
const FLAT = 5472;
const HIDDEN = 768;

export interface WeightEntry {
  name: string;
  shape: number[];
  offset: number;
  type: 'float32' | 'int8';
  /** For int8 weights: where the scale of each output column is stored. */
  scale?: number;
}

/** The weights as one JSON file. Some web hosts refuse to serve files of raw numbers. */
export interface ModelFile {
  tensors: WeightEntry[];
  /** All the weights end to end, in base64. Offsets above are in bytes. */
  data: string;
}

/**
 * The onset half of Google Magenta's "Onsets and Frames" piano transcription model, run as a stream: it carries its
 * memory from one call to the next. For every 32 ms frame it gives the probability that each of the 88 keys was just
 * struck. tools/export_model.py describes how the weight file was made.
 */
export class OnsetModel {
  private readonly weights: Record<string, tf.Tensor> = {};
  private h: tf.Tensor2D;
  private c: tf.Tensor2D;
  /** Trailing frames kept as left context for the next call. */
  private pending: Float32Array;

  constructor(file: ModelFile) {
    const data = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)).buffer;
    for (const e of file.tensors) {
      const size = e.shape.reduce((a, b) => a * b, 1);
      let values: Float32Array;
      if (e.type === 'int8') {
        const columns = e.shape[e.shape.length - 1]!;
        const q = new Int8Array(data, e.offset, size);
        const scale = new Float32Array(data, e.scale!, columns);
        values = Float32Array.from(q, (v, i) => v * scale[i % columns]!);
      } else {
        values = new Float32Array(data, e.offset, size).slice();
      }
      this.weights[e.name] = tf.tensor(values, e.shape);
    }
    this.h = tf.zeros([1, UNITS]);
    this.c = tf.zeros([1, UNITS]);
    this.pending = new Float32Array(CONTEXT * MELS);
  }

  /** Forget everything heard so far. */
  reset(): void {
    tf.dispose([this.h, this.c]);
    this.h = tf.zeros([1, UNITS]);
    this.c = tf.zeros([1, UNITS]);
    this.pending = new Float32Array(CONTEXT * MELS);
  }

  /** Takes mel frames and returns 88 probabilities for each frame that now has its full context. */
  process(mel: Float32Array): Float32Array {
    const input = new Float32Array(this.pending.length + mel.length);
    input.set(this.pending);
    input.set(mel, this.pending.length);
    const frames = input.length / MELS - 2 * CONTEXT;
    if (frames < 1) {
      this.pending = input;
      return new Float32Array(0);
    }
    this.pending = input.slice(frames * MELS);

    const [out, h, c] = tf.tidy(() => this.run(input, frames));
    tf.dispose([this.h, this.c]);
    this.h = h;
    this.c = c;
    const result = out.dataSync() as Float32Array;
    out.dispose();
    return Float32Array.from(result);
  }

  private run(input: Float32Array, frames: number): [tf.Tensor2D, tf.Tensor2D, tf.Tensor2D] {
    const w = (name: string) => this.weights[name]!;
    let x: tf.Tensor4D = tf.tensor4d(input, [1, frames + 2 * CONTEXT, MELS, 1]);
    for (let i = 0; i < 3; i++) {
      // No padding in time: the extra frames supply the context instead.
      const y = tf.conv2d(x, w(`conv${i}.w`) as tf.Tensor4D, 1, [[0, 0], [0, 0], [1, 1], [0, 0]]);
      x = tf.relu(tf.add(y, w(`conv${i}.b`)));
      if (i > 0) x = tf.maxPool(x, [1, 2], [1, 2], 'valid');
    }
    const flat = tf.reshape(x, [frames, FLAT]) as tf.Tensor2D;
    const small = tf.matMul(flat, w('fcA.w') as tf.Tensor2D);
    const hidden = tf.relu(tf.add(tf.matMul(small, w('fcB.w') as tf.Tensor2D), w('fcB.b'))) as tf.Tensor2D;

    let h = this.h;
    let c = this.c;
    const steps: tf.Tensor2D[] = [];
    for (let t = 0; t < frames; t++) {
      const z = tf.add(tf.matMul(tf.concat([tf.slice(hidden, [t, 0], [1, HIDDEN]), h], 1), w('lstm.w') as tf.Tensor2D), w('lstm.b'));
      const [input, cell, forget, output] = tf.split(z, 4, 1);
      c = tf.add(tf.mul(c, tf.sigmoid(forget!)), tf.mul(tf.sigmoid(input!), tf.tanh(cell!)));
      h = tf.mul(tf.tanh(c), tf.sigmoid(output!));
      steps.push(h);
    }
    const out = tf.sigmoid(tf.add(tf.matMul(tf.concat(steps, 0), w('out.w') as tf.Tensor2D), w('out.b'))) as tf.Tensor2D;
    if (out.shape[1] !== KEYS) throw new Error('Model output does not cover 88 keys');
    return [out, h, c];
  }
}
