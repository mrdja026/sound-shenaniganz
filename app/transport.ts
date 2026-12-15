export type Mix = { muted: boolean, solo: boolean, volume: number }
export type ClipRange = { sourceStart: number, sourceEnd: number, start: number }

export function level(stem: Mix, soloing: boolean) {
  return (soloing ? stem.solo : !stem.muted) ? stem.volume : 0
}

export class Transport {
  private nodes: { source: AudioBufferSourceNode, gain: GainNode, envelope: GainNode, index: number }[] = []
  private levels: number[] = []
  private offset = 0
  private start = 0
  readonly duration: number

  constructor(private context: BaseAudioContext, private stems: AudioBuffer[], private offsets: number[] = stems.map(() => 0),
    private output: AudioNode = context.destination, private clips: (ClipRange | undefined)[] = []) {
    this.duration = Math.max(0, ...stems.map((stem, index) => {
      const clip = clips[index]
      return clip ? clip.start + clip.sourceEnd - clip.sourceStart : stem.duration + offsets[index]
    }))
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
      const clip = this.clips[index]
      if ((clip ? clip.start + clip.sourceEnd - clip.sourceStart : buffer.duration + this.offsets[index]) <= this.offset) return []
      const source = this.context.createBufferSource()
      source.buffer = buffer
      const gain = this.context.createGain()
      const envelope = this.context.createGain()
      gain.gain.value = this.levels[index] ?? 1
      source.connect(envelope).connect(gain).connect(this.output)
      return [{ source, gain, envelope, index }]
    })
    // Schedule the complete set against one clock, ahead of the next live render block.
    this.start = this.context.currentTime + (this.context instanceof AudioContext ? 0.02 : 0)
    for (const { source, envelope, index } of this.nodes) {
      const clip = this.clips[index]
      const position = clip?.start ?? this.offsets[index]
      const delay = Math.max(0, position - this.offset)
      const elapsed = Math.max(0, this.offset - position)
      if (clip) {
        const length = clip.sourceEnd - clip.sourceStart
        const fade = Math.min(0.005, length / 2)
        const when = this.start + delay
        const value = Math.min(1, elapsed / fade, (length - elapsed) / fade)
        envelope.gain.setValueAtTime(Math.max(0, value), when)
        if (elapsed < fade) envelope.gain.linearRampToValueAtTime(1, when + fade - elapsed)
        if (elapsed < length - fade) envelope.gain.setValueAtTime(1, when + length - fade - elapsed)
        envelope.gain.linearRampToValueAtTime(0, when + length - elapsed)
        source.start(when, clip.sourceStart + elapsed, length - elapsed)
      } else source.start(this.start + delay, elapsed)
    }
  }

  pause() {
    this.offset = this.position
    for (const { source, gain, envelope } of this.nodes) {
      source.stop()
      source.disconnect()
      gain.disconnect()
      envelope.disconnect()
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
