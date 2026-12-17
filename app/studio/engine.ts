import { channelGain, mixBpm, projectEnd, runs, semitones, speed, STEMS, stemOf, toSeconds, type LibrarySong, type Project, type StemKey, type Track } from './model'

export const SAMPLE_RATE = 44100
const EDGE = 0.005
const SWAP = 0.012
// Room for two full songs at once. A saved file gets its final loudness and a limiter on the server.
export const HEADROOM = 0.7

type Songs = (id: string) => LibrarySong | undefined
// The sound of one stem at one speed and pitch. Drums keep their pitch, so a key change never touches them.
export type Want = { id: string, ratio: number, semitones: number }
type Take = { ratio: number, semitones: number, buffer: AudioBuffer }
export type Takes = (want: Want) => { ratio: number, buffer: AudioBuffer } | undefined
type Voice = { source: AudioBufferSourceNode, edge: GainNode, swap: GainNode }

export function wanted(project: Project, track: Track, song: LibrarySong | undefined, stem: StemKey): Want | undefined {
  const file = stemOf(song, stem)
  return file && { id: file.id, ratio: speed(project, track), semitones: stem === 'drums' ? 0 : semitones(project, track, song) }
}
const original = (want: Want) => want.ratio === 1 && want.semitones === 0
const keyOf = (want: Want) => [want.id, want.ratio, want.semitones].join('|')
const exact = (take: Take, want: Want) => take.ratio === want.ratio && take.semitones === want.semitones

class Desk {
  private strips = new Map<string, GainNode>()
  constructor(private context: BaseAudioContext, private output: AudioNode) {}
  strip(track: Track, stem: StemKey, gain: number) {
    const key = track.id + '/' + stem
    let node = this.strips.get(key)
    if (!node) {
      node = this.context.createGain()
      node.gain.value = gain
      node.connect(this.output)
      this.strips.set(key, node)
    }
    return node
  }
  levels(project: Project) {
    const alive = new Set<string>()
    for (const track of project.tracks) for (const stem of STEMS) {
      const key = track.id + '/' + stem
      alive.add(key)
      this.strips.get(key)?.gain.setTargetAtTime(channelGain(project, track, stem), this.context.currentTime, 0.005)
    }
    for (const [key, node] of this.strips) if (!alive.has(key)) { node.disconnect(); this.strips.delete(key) }
  }
}

function schedule(context: BaseAudioContext, desk: Desk, project: Project, songs: Songs, takes: Takes, from: number, when: number, swap: boolean) {
  const voices: Voice[] = []
  for (const track of project.tracks) for (const stem of STEMS) {
    const want = wanted(project, track, songs(track.songId), stem), take = want && takes(want)
    if (!want || !take) continue
    // Until the finished sound arrives, the closest one plays at the right speed, so songs stay together.
    const rate = Math.abs(want.ratio / take.ratio - 1) < 1e-5 ? 1 : want.ratio / take.ratio
    for (const run of runs(project, track, stem)) {
      const length = (Math.min(run.b, take.buffer.duration * take.ratio) - run.a) / want.ratio
      const elapsed = Math.max(0, from - run.start)
      if (length - elapsed <= 1e-4) continue
      const source = context.createBufferSource(), edge = context.createGain(), fade = context.createGain()
      source.buffer = take.buffer
      source.playbackRate.value = rate
      source.connect(edge).connect(fade).connect(desk.strip(track, stem, channelGain(project, track, stem)))
      const begin = when + Math.max(0, run.start - from), end = begin + length - elapsed, ramp = Math.min(EDGE, length / 2)
      edge.gain.setValueAtTime(Math.min(1, elapsed / ramp, (length - elapsed) / Math.max(ramp, Math.min(run.out ?? 0, length - ramp))), begin)
      if (elapsed < ramp) edge.gain.linearRampToValueAtTime(1, begin + ramp - elapsed)
      const out = Math.max(ramp, Math.min(run.out ?? 0, length - ramp))
      if (elapsed < length - out) edge.gain.setValueAtTime(1, end - out)
      edge.gain.linearRampToValueAtTime(0, end)
      if (swap && elapsed > 0) {
        fade.gain.setValueAtTime(0, when)
        fade.gain.linearRampToValueAtTime(1, when + SWAP)
      }
      source.start(begin, run.a / take.ratio + elapsed * rate, (length - elapsed) * rate)
      voices.push({ source, edge, swap: fade })
    }
  }
  return voices
}

export async function renderProject(project: Project, songs: Songs, takes: Takes) {
  const frames = Math.ceil(toSeconds(project, projectEnd(project)) * SAMPLE_RATE)
  if (!frames) throw new Error('The mix is empty.')
  const context = new OfflineAudioContext(2, frames, SAMPLE_RATE)
  schedule(context, new Desk(context, context.destination), project, songs, takes, 0, 0, false)
  return context.startRendering()
}

// Gets the sound of a stem. With cachedOnly it returns null when it would first have to be prepared.
export type FetchTake = (want: Want, signal: AbortSignal, cachedOnly: boolean) => Promise<{ bytes: ArrayBuffer, gain: number } | null>

export class Engine {
  private context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' })
  private master = this.context.createGain()
  private meters = [this.context.createAnalyser(), this.context.createAnalyser()]
  private desk = new Desk(this.context, this.master)
  private takes = new Map<string, Take[]>()
  private jobs = new Map<string, AbortController>()
  private failed = new Set<string>()
  private slots = 4
  private waiting: (() => void)[] = []
  private voices: Voice[] = []
  private from = 0
  private began = 0
  private bpm = 0
  private layout = ''
  private active = false
  private project?: Project
  private samples = new Float32Array(1024)
  onLoad = () => {}
  onError = (_message: string) => {}

  constructor(private songs: Songs, private fetchTake: FetchTake) {
    this.master.gain.value = HEADROOM
    const split = this.context.createChannelSplitter(2)
    this.master.connect(this.context.destination)
    this.master.connect(split)
    this.meters.forEach((meter, index) => { meter.fftSize = 1024; split.connect(meter, index) })
  }

  get playing() { return this.active }
  get seconds() { return this.active ? this.from + Math.max(0, this.context.currentTime - this.began) : this.from }
  peaks() {
    return this.meters.map(meter => {
      if (!this.active) return 0
      meter.getFloatTimeDomainData(this.samples)
      let peak = 0
      for (const value of this.samples) if (Math.abs(value) > peak) peak = Math.abs(value)
      return peak
    })
  }

  private wants(project: Project, tracks = project.tracks) {
    const found = new Map<string, Want>()
    for (const track of tracks) for (const stem of STEMS) {
      if (!track.sections.some(section => section.on[stem])) continue
      const want = wanted(project, track, this.songs(track.songId), stem)
      if (want) found.set(keyOf(want), want)
    }
    return found
  }
  private ready = (want: Want) => !!this.takes.get(want.id)?.some(take => exact(take, want))
  private pick: Takes = want => {
    const distance = (take: Take) => Math.abs(Math.log2(take.ratio / want.ratio)) * 12 + Math.abs(take.semitones - want.semitones)
    return this.takes.get(want.id)?.reduce((best, take) => distance(take) < distance(best) ? take : best)
  }
  // '' when a track sounds exactly as it should, otherwise what it is waiting for.
  state(track: Track): '' | 'loading' | 'adjusting' {
    if (!this.project) return ''
    const open = [...this.wants(this.project, [track]).values()].filter(want => !this.ready(want) && !this.failed.has(keyOf(want)))
    return !open.length ? '' : open.some(want => !this.takes.has(want.id)) ? 'loading' : 'adjusting'
  }

  private async slot<T>(work: () => Promise<T>) {
    if (this.slots > 0) this.slots--
    else await new Promise<void>(done => this.waiting.push(done))
    try { return await work() }
    finally { const next = this.waiting.shift(); if (next) next(); else this.slots++ }
  }
  private async load(want: Want, signal: AbortSignal) {
    const get = async (item: Want, cachedOnly: boolean) => {
      if (signal.aborted) return false
      const sound = await this.fetchTake(item, signal, cachedOnly)
      if (!sound) return false
      const buffer = await this.decode(sound)
      if (signal.aborted) return false
      const list = this.takes.get(item.id) ?? []
      if (!list.some(take => exact(take, item))) list.push({ ratio: item.ratio, semitones: item.semitones, buffer })
      this.takes.set(item.id, list)
      this.changed()
      return true
    }
    if (original(want)) return void await get(want, false)
    if (!this.takes.has(want.id)) {
      if (await this.slot(() => get(want, true))) return
      await this.slot(() => get({ id: want.id, ratio: 1, semitones: 0 }, false))
    } else await new Promise(done => setTimeout(done, 450)) // The tempo is often changed several times in a row.
    await this.slot(() => get(want, false))
  }
  private changed() {
    const wants = this.project ? [...this.wants(this.project).values()] : []
    for (const [id, list] of this.takes) {
      const mine = wants.filter(want => want.id === id)
      if (mine.length && mine.every(this.ready)) this.takes.set(id, list.filter(take => mine.some(want => exact(take, want))))
    }
    if (this.active) this.restart(true)
    this.onLoad()
  }

  // Every sound that a project needs, exactly as it should be. Used for saving, also when another project is open.
  async finished(project: Project): Promise<Takes> {
    const found = new Map<string, Take>()
    await Promise.all([...this.wants(project)].map(([key, want]) => this.slot(async () => {
      let take = this.takes.get(want.id)?.find(item => exact(item, want))
      if (!take) {
        const sound = await this.fetchTake(want, new AbortController().signal, false)
        if (!sound) throw new Error('A stem could not be prepared.')
        take = { ratio: want.ratio, semitones: want.semitones, buffer: await this.decode(sound) }
      }
      found.set(key, take)
    })))
    return want => found.get(keyOf(want))
  }
  private async decode({ bytes, gain }: { bytes: ArrayBuffer, gain: number }) {
    const buffer = await this.context.decodeAudioData(bytes)
    if (gain !== 1) for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel)
      for (let i = 0; i < data.length; i++) data[i] *= gain
    }
    return buffer
  }

  // Keeps the sound in step with the project. Only stems of songs in the mix stay in memory.
  update(project: Project) {
    const bpm = mixBpm(project)
    if (this.project === project && this.bpm && bpm !== this.bpm) {
      // The playhead stays on the same beat.
      const now = this.seconds
      if (this.active) this.began = this.context.currentTime
      this.from = now * this.bpm / bpm
      this.layout = ''
    }
    this.bpm = bpm
    this.project = project
    this.desk.levels(project)
    const wants = this.wants(project), keep = new Set(project.tracks.flatMap(track => STEMS.map(stem => stemOf(this.songs(track.songId), stem)?.id)))
    for (const id of this.takes.keys()) if (!keep.has(id)) this.takes.delete(id)
    for (const [key, job] of this.jobs) if (!wants.has(key)) { job.abort(); this.jobs.delete(key) }
    this.failed.clear()
    if (this.active) this.restart()
    for (const [key, want] of wants) {
      if (this.ready(want) || this.jobs.has(key)) continue
      const job = new AbortController()
      this.jobs.set(key, job)
      void this.load(want, job.signal).catch(error => {
        if (job.signal.aborted) return
        this.failed.add(key)
        this.onError(error instanceof Error ? error.message : 'Could not load a stem.')
      }).finally(() => {
        if (this.jobs.get(key) === job) this.jobs.delete(key)
        this.onLoad()
      })
    }
  }

  private restart(force = false) {
    const project = this.project!
    const layout = this.describe(project)
    if (!force && layout === this.layout) return
    this.layout = layout
    const when = this.context.currentTime + 0.03, from = this.from + Math.max(0, when - this.began)
    this.stopVoices(when)
    this.voices = schedule(this.context, this.desk, project, this.songs, this.pick, from, when, true)
  }
  private describe(project: Project) {
    return JSON.stringify([project.bpm, project.tracks.map(track => [track.id, speed(project, track), semitones(project, track, this.songs(track.songId)), STEMS.map(stem => runs(project, track, stem))])])
  }
  private stopVoices(when: number) {
    for (const { source, swap } of this.voices) {
      swap.gain.cancelScheduledValues(when)
      swap.gain.setValueAtTime(1, when)
      swap.gain.linearRampToValueAtTime(0, when + SWAP)
      source.onended = () => swap.disconnect()
      source.stop(when + SWAP + 0.005)
    }
    this.voices = []
  }

  async play(project: Project) {
    if (this.active) return
    await this.context.resume()
    this.update(project)
    // Wait for the finished sound, but not forever: after a while the preview is good enough to start.
    const asked = performance.now()
    for (;;) {
      const open = [...this.wants(project).values()].filter(want => !this.ready(want) && !this.failed.has(keyOf(want)))
      if (!open.length || (performance.now() - asked > 8000 && open.every(want => this.takes.has(want.id)))) break
      await new Promise(done => setTimeout(done, 40))
      if (this.active || this.project !== project) return
    }
    if (this.from >= toSeconds(project, projectEnd(project)) - 0.01) this.from = 0
    this.began = this.context.currentTime + 0.03
    this.active = true
    this.desk.levels(project)
    this.layout = this.describe(project)
    this.voices = schedule(this.context, this.desk, project, this.songs, this.pick, this.from, this.began, true)
  }
  pause() {
    if (!this.active) return
    this.from = this.seconds
    this.active = false
    this.stopVoices(this.context.currentTime)
  }
  seek(seconds: number) {
    const target = Math.max(0, seconds)
    if (!this.active) { this.from = target; return }
    const when = this.context.currentTime + 0.02
    this.stopVoices(when)
    this.from = target
    this.began = when
    this.voices = schedule(this.context, this.desk, this.project!, this.songs, this.pick, target, when, true)
  }
}
