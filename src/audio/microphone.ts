import wasmUrl from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url';
import modelUrl from '../assets/onset-model.json?url';
import captureUrl from './capture.worklet.js?url';
import ListenerWorker from './listener.worker.ts?worker';
import type { Range } from './mel.ts';
import type { Frames } from './pipeline.ts';
import type { FromWorker, Recording, ToWorker } from './protocol.ts';

export interface Listening {
  onFrames(frames: Frames, secondsPerFrame: number): void;
}

export class MicrophoneError extends Error {}

/** The open microphone and the note detector behind it. */
export class Microphone {
  onLevel: (peak: number) => void = () => {};
  onPitch: (cents: number | null) => void = () => {};
  onFailure: (message: string) => void = () => {};
  /** When the current take began, in milliseconds by the page's clock. */
  since = 0;
  private readonly worker: Worker;
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private tap: AudioNode | null = null;
  private listening: Listening | null = null;
  private take = 0;
  private without: Range | null = null;
  private ready: Promise<void>;
  /** Who is waiting for a recording, first come first served. */
  private readonly waiting: ((r: Recording) => void)[] = [];

  constructor() {
    this.worker = new ListenerWorker();
    let markReady = () => {};
    let markFailed = (_: Error) => {};
    const answered = new Promise<void>((resolve, reject) => ([markReady, markFailed] = [resolve, reject]));
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      switch (data.type) {
        case 'ready':
          return markReady();
        case 'failed':
          markFailed(new MicrophoneError(data.message));
          return this.onFailure(data.message);
        case 'frames':
          if (data.take !== this.take) return;
          this.since = performance.now() + 1000 * (data.began - this.context!.currentTime);
          return this.listening?.onFrames(data, data.secondsPerFrame);
        case 'level':
          return this.onLevel(data.peak);
        case 'pitch':
          if (data.take === this.take) this.onPitch(data.cents);
          return;
        case 'recording':
          this.waiting.shift()?.(data);
      }
    };
    this.worker.onerror = () => {
      const message = 'The note detector stopped. Reload the page and try again.';
      markFailed(new MicrophoneError(message));
      this.onFailure(message);
    };
    this.ready = this.load().then(() => answered);
    this.ready.catch(() => {});
  }

  /** Name of the microphone in use, once open. */
  get label(): string {
    return this.stream?.getAudioTracks()[0]?.label ?? '';
  }

  get deviceId(): string | undefined {
    return this.stream?.getAudioTracks()[0]?.getSettings().deviceId;
  }

  get isOpen(): boolean {
    return this.stream?.active === true;
  }

  /** Where else to play sound while the microphone is open. Without a click, browsers allow that only then. */
  get output(): AudioContext | null {
    return this.context;
  }

  /** Whether the browser will hand over the microphone without asking. */
  static async isAllowed(): Promise<boolean> {
    try {
      return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state === 'granted';
    } catch {
      return false;
    }
  }

  /** Ask for the microphone and start it. Must be called from a click unless the microphone is already allowed. */
  async open(deviceId?: string): Promise<void> {
    this.context ??= new AudioContext({ latencyHint: 'interactive' });
    void this.context.resume();
    this.closeStream();
    if (!navigator.mediaDevices) throw new MicrophoneError('This page can only use the microphone from a secure (https) address.');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // These are built for speech and would wipe out most of a piano's sound.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
      });
    } catch (e) {
      throw new MicrophoneError(explain(e));
    }
    this.stream.getAudioTracks()[0]!.onended = () => this.onFailure('The microphone was disconnected. Connect it, then try again.');
    await this.ready;
    // Without a click, browsers run no sound until a microphone is open. Now it is.
    await Promise.race([this.context.resume(), new Promise((resolve) => setTimeout(resolve, 1500))]);
    if (this.context.state !== 'running') {
      this.closeStream();
      throw new MicrophoneError('Press Start to begin listening.');
    }
    const channel = new MessageChannel();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.tap = await tapSamples(this.context, channel.port1);
    this.source.connect(this.tap);
    this.send({ type: 'connect', port: channel.port2, rate: this.context.sampleRate }, [channel.port2]);
  }

  /** Start a fresh take. Time is counted from now. */
  listen(listening: Listening, options: { cents: number; record: boolean }): void {
    this.take++;
    this.listening = listening;
    this.send({ type: 'restart', ...options });
  }

  /** Stop listening to a range of pitches, where the page makes a sound of its own. With null, the next take hears all of them again. */
  leaveOut(range: Range | null): void {
    if (range === this.without) return;
    this.without = range;
    this.send({ type: 'leave out', range });
  }

  /** Drop the recording of anything before this time in the current take. */
  forget(before: number): void {
    this.send({ type: 'forget', before });
  }

  /** Stop the current take and return its recording, which is empty if none was asked for. */
  finish(): Promise<Recording> {
    this.listening = null;
    const got = new Promise<Recording>((resolve) => this.waiting.push(resolve));
    this.send({ type: 'finish' });
    return got;
  }

  async devices(): Promise<MediaDeviceInfo[]> {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId);
  }

  closeStream(): void {
    this.source?.disconnect();
    this.tap?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private async load(): Promise<void> {
    const [model, wasm] = await Promise.all([download(modelUrl).then((r) => r.json()), download(wasmUrl).then((r) => r.arrayBuffer())]);
    this.send({ type: 'load', model, wasm }, [wasm]);
  }

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new MicrophoneError('The note detector could not be downloaded. Check your connection and reload the page.');
  return response;
}

/** Sends every sample that reaches the returned node to `port`. */
async function tapSamples(context: AudioContext, port: MessagePort): Promise<AudioNode> {
  try {
    await context.audioWorklet.addModule(captureUrl);
    const node = new AudioWorkletNode(context, 'capture', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    node.port.postMessage(port, [port]);
    return node;
  } catch {
    // Some embedded pages may not load worklets. This older route does the same job on the page's own thread.
    const node = context.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => port.postMessage({ samples: e.inputBuffer.getChannelData(0).slice(), end: context.currentTime });
    node.connect(context.destination);
    return node;
  }
}

function explain(e: unknown): string {
  switch (e instanceof DOMException ? e.name : '') {
    case 'NotAllowedError':
      return 'The microphone is blocked for this page. Allow it from the icon beside the address bar, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found. Connect one, then try again.';
    case 'NotReadableError':
      return 'Another app is using the microphone. Close it, then try again.';
    default:
      return 'The microphone could not be started. Reload the page and try again.';
  }
}
