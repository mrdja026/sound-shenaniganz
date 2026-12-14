export class Transport {
  private nodes: AudioBufferSourceNode[] = []
  private offset = 0
  private start = 0
  readonly duration: number

  constructor(private context: BaseAudioContext, private stems: AudioBuffer[]) {
    this.duration = Math.max(0, ...stems.map(stem => stem.duration))
  }

  get position() {
    const elapsed = this.nodes.length ? Math.max(0, this.context.currentTime - this.start) : 0
    return Math.min(this.duration, this.offset + elapsed)
  }

  get playing() {
    return this.nodes.length > 0 && this.position < this.duration
  }

  play() {
    if (this.playing || !this.duration) return
    if (this.position >= this.duration) this.seek(0)
    this.nodes = this.stems.filter(stem => stem.duration > this.offset).map(buffer => {
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.connect(this.context.destination)
      return source
    })
    // Schedule the complete set against one clock, ahead of the next live render block.
    this.start = this.context.currentTime + (this.context instanceof AudioContext ? 0.02 : 0)
    for (const node of this.nodes) node.start(this.start, this.offset)
  }

  pause() {
    this.offset = this.position
    for (const node of this.nodes) {
      node.stop()
      node.disconnect()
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
