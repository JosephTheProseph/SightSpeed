/**
 * A tick above 8 kHz. The note detection listens to nothing up there, whereas an ordinary click would come through the
 * microphone and be taken for a struck key. It slides down a little, so that it sounds less like a whistle.
 */
const FROM_HZ = 9500;
const TO_HZ = 8800;
const SECONDS = 0.035;
/** It swells up this gently, since a sudden start can be heard at every pitch, and then dies away. */
const ATTACK = 0.003;
const DECAY = 0.009;
const VOLUME = 0.8;
/** Seconds of quiet before the first tick. */
const PAUSE = 0.6;

export function tick(rate: number): Float32Array<ArrayBuffer> {
  return Float32Array.from({ length: Math.round(SECONDS * rate) }, (_, i) => {
    const t = i / rate;
    const loud = (t < ATTACK ? 0.5 - 0.5 * Math.cos((Math.PI * t) / ATTACK) : Math.exp((ATTACK - t) / DECAY)) * (1 - t / SECONDS);
    return VOLUME * loud * Math.sin(2 * Math.PI * (FROM_HZ - ((FROM_HZ - TO_HZ) * t) / (2 * SECONDS)) * t);
  });
}

/** Ticks at a steady tempo for as long as it is asked to. */
export class Metronome {
  /** Told how far apart the ticks are and in how many seconds the first one comes, or null when they stop. */
  onChange: (beat: number | null, first: number) => void = () => {};
  private ticks: AudioBufferSourceNode | null = null;
  private beat: number | null = null;
  private began = 0;
  private own: AudioContext | null = null;

  /**
   * Tick every `beat` seconds, or not at all. A new tempo takes over with the next tick, and the same again changes nothing.
   * `output` is where to play, if there is a place already. Otherwise it makes one of its own, for which browsers want a click.
   */
  keep(beat: number | null, output: AudioContext | null): void {
    if (beat === this.beat) return;
    if (beat == null) {
      this.ticks?.stop();
      this.ticks = null;
      this.beat = null;
      return this.onChange(null, 0);
    }
    // Once it ticks it stays in its place, because each has a clock of its own.
    const context = this.ticks?.context ?? output ?? (this.own ??= new AudioContext());
    const now = context.currentTime;
    const at = this.beat == null ? now + PAUSE : this.began + this.beat * Math.ceil((now + SECONDS - this.began) / this.beat);
    this.ticks?.stop(at);
    // One beat of sound that goes round and round keeps time by itself, however busy the page is.
    const { sampleRate } = context;
    const buffer = context.createBuffer(1, Math.round(beat * sampleRate), sampleRate);
    buffer.copyToChannel(tick(sampleRate), 0);
    const ticks = context.createBufferSource();
    ticks.buffer = buffer;
    ticks.loop = true;
    ticks.connect(context.destination);
    ticks.start(at);
    [this.ticks, this.beat, this.began] = [ticks, beat, at];
    this.onChange(beat, at - now);
  }
}
