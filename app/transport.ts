export type Mix = { muted: boolean, solo: boolean, volume: number }

export function level(stem: Mix, soloing: boolean) {
  return (soloing ? stem.solo : !stem.muted) ? stem.volume : 0
}

export class Transport {
  private nodes: { source: AudioBufferSourceNode, gain: GainNode, index: number }[] = []
  private levels: number[] = []
  private offset = 0
  private start = 0
  readonly duration: number

  constructor(private context: BaseAudioContext, private stems: AudioBuffer[], private offsets: number[] = stems.map(() => 0),
    private output: AudioNode = context.destination) {
    this.duration = Math.max(0, ...stems.map((stem, index) => stem.duration + offsets[index]))
  }

  get position() {
    const elapsed = this.nodes.length ? Math.max(0, this.context.currentTime - this.start) : 0
    return Math.min(this.duration, this.offset + elapsed)
  }

  get playing() {
    return this.nodes.length > 0 && this.position < this.duration
  }

  setMix(mix: Mix[]) {
    const soloing = mix.some(stem => stem.solo)
    this.levels = mix.map(stem => level(stem, soloing))
    const now = this.context.currentTime
    for (const { gain, index } of this.nodes) {
      gain.gain.setTargetAtTime(this.levels[index], now, 0.003)
    }
  }

  play() {
    if (this.playing || !this.duration) return
    if (this.position >= this.duration) this.seek(0)
    this.nodes = this.stems.flatMap((buffer, index) => {
      if (buffer.duration + this.offsets[index] <= this.offset) return []
      const source = this.context.createBufferSource()
      source.buffer = buffer
      const gain = this.context.createGain()
      gain.gain.value = this.levels[index] ?? 1
      source.connect(gain).connect(this.output)
      return [{ source, gain, index }]
    })
    // Schedule the complete set against one clock, ahead of the next live render block.
    this.start = this.context.currentTime + (this.context instanceof AudioContext ? 0.02 : 0)
    for (const { source, index } of this.nodes) {
      const delay = Math.max(0, this.offsets[index] - this.offset)
      source.start(this.start + delay, Math.max(0, this.offset - this.offsets[index]))
    }
  }

  pause() {
    this.offset = this.position
    for (const { source, gain } of this.nodes) {
      source.stop()
      source.disconnect()
      gain.disconnect()
    }
    this.nodes = []
  }

  seek(seconds: number) {
    const resume = this.playing
    this.pause()
    this.offset = Math.max(0, Math.min(seconds, this.duration))
    if (resume && this.offset < this.duration) this.play()
  }
}
