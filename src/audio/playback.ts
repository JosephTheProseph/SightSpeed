import type { Recording } from './protocol.ts';

/** Plays a take back and reports where it has got to, in seconds from the start of the take. */
export class Playback {
  onTime: (seconds: number) => void = () => {};
  onStop: () => void = () => {};
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private frame = 0;

  get playing(): boolean {
    return this.source != null;
  }

  play({ rate, samples, from: earliest }: Recording, at = 0): void {
    this.stop();
    const from = Math.max(at, earliest);
    this.context ??= new AudioContext();
    const context = this.context;
    void context.resume();
    const buffer = context.createBuffer(1, Math.max(1, samples.length), rate);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    // Microphones record quietly, so bring the take up to a comfortable level.
    const volume = context.createGain();
    volume.gain.value = Math.min(12, 0.8 / Math.max(0.01, loudest(samples)));
    source.connect(volume).connect(context.destination);
    const began = context.currentTime - from;
    source.start(0, from - earliest);
    source.onended = () => this.source === source && this.stop();
    this.source = source;
    const tick = () => {
      if (this.source !== source) return;
      this.onTime(context.currentTime - began);
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  stop(): void {
    if (!this.source) return;
    const source = this.source;
    this.source = null;
    cancelAnimationFrame(this.frame);
    source.onended = null;
    source.stop();
    this.onStop();
  }
}

function loudest(samples: Float32Array): number {
  let most = 0;
  for (const x of samples) most = Math.max(most, Math.abs(x));
  return most;
}
