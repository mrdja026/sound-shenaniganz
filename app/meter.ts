export class Meter {
  private constructor(readonly input: AudioWorkletNode) {}
  static async create(context: AudioContext, report: (peak: number) => void) {
    await context.audioWorklet.addModule(new URL('./meter-worklet.js?no-inline', import.meta.url))
    const node = new AudioWorkletNode(context, 'output-meter', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2,
    })
    node.port.onmessage = event => report(event.data as number)
    node.connect(context.destination)
    return new Meter(node)
  }
}
