// wake-worklet.js
// ------------------------------------------------------------
// Runs in the browser's sound thread. Collects the microphone's sound into
// bits of 0.1 second (1,600 samples) and hands each one to wake.js.
// ------------------------------------------------------------
const SIZE = 1600;

class WakeTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bit = new Float32Array(SIZE);
    this.at = 0;
  }

  process(inputs) {
    for (const v of inputs[0]?.[0] || []) {
      this.bit[this.at++] = v;
      if (this.at === SIZE) {
        this.port.postMessage(this.bit, [this.bit.buffer]);
        this.bit = new Float32Array(SIZE);
        this.at = 0;
      }
    }
    return true;
  }
}

registerProcessor('wake-tap', WakeTap);
