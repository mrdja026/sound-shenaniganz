class OutputMeter extends AudioWorkletProcessor {
  constructor() {
    super()
    this.peak = 0
    this.frames = 0
  }
  process(inputs, outputs) {
    const input = inputs[0], output = outputs[0]
    for (let c = 0; c < output.length; c++) {
      const source = input[c]
      if (!source) { output[c].fill(0); continue }
      output[c].set(source)
      for (const value of source) this.peak = Math.max(this.peak, Math.abs(value))
    }
    this.frames += output[0].length
    if (this.frames >= 2048) {
      this.port.postMessage(this.peak)
      this.peak = 0
      this.frames = 0
    }
    return true
  }
}
registerProcessor('output-meter', OutputMeter)
