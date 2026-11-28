class SpeakingRecorder extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.maximum = options.processorOptions.maximum;
    this.count = 0;
    this.sum = 0;
    this.inputFrames = 0;
    this.phase = 0;
    this.buffer = new Int16Array(800);
    this.used = 0;
    this.port.onmessage = () => this.finish();
  }

  send() {
    if (!this.used) return;
    const chunk = this.buffer.slice(0, this.used);
    this.port.postMessage(chunk, [chunk.buffer]);
    this.used = 0;
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    this.send();
    this.port.postMessage("done");
  }

  process(inputs) {
    if (this.finished) return false;
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (const sample of samples) {
      this.sum += sample;
      this.inputFrames += 1;
      this.phase += 8000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const average = Math.max(-1, Math.min(1, this.sum / this.inputFrames));
      this.sum = 0;
      this.inputFrames = 0;
      this.buffer[this.used++] = Math.round(average * (average < 0 ? 32768 : 32767));
      this.count += 1;
      if (this.used === this.buffer.length) this.send();
      if (this.count === this.maximum) {
        this.finish();
        return false;
      }
    }
    return true;
  }
}

registerProcessor("speaking-recorder", SpeakingRecorder);
