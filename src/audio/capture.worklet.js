/** Passes microphone samples on, a block at a time, to whichever port it is given, each with the moment at which it ends. */
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(1024);
    this.filled = 0;
    this.out = null;
    this.port.onmessage = (e) => {
      this.out = e.data;
    };
  }

  process([input]) {
    const samples = input[0];
    if (!samples || !this.out) return true;
    for (let i = 0; i < samples.length; i++) {
      this.block[this.filled++] = samples[i];
      if (this.filled === this.block.length) {
        this.out.postMessage({ samples: this.block, end: currentTime + (i + 1) / sampleRate }, [this.block.buffer]);
        this.block = new Float32Array(1024);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('capture', Capture);
