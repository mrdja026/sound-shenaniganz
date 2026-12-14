import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FolderOpen, Pause, Play, SkipBack, Plus, Layers3 } from 'lucide-react'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/latin-500.css'
import { Orbit, Ribbons } from './Orbit'
import { Transport } from './transport'
import { Mixer, newSong, soundOf, type Stem, type Song } from './Mixer'
import { Separation } from './Separation'
import { Meter } from './meter'
import { renderMix } from './export'
import { AnalysisPanel } from './AnalysisPanel'
import { requestSongAnalysis, songFingerprint, type KeyInfo, type SongAnalysis } from './analysis'
import './style.css'

const digits = (n: number) => String(Math.floor(n)).padStart(2, '0')
const clock = (s: number) => digits(s / 60) + ':' + digits(s % 60)
let stemSerial = 0

function App() {
  const input = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const audio = useRef<AudioContext | null>(null)
  const meter = useRef<Meter | null>(null)
  const playbackRequest = useRef(0)
  const transport = useRef<Transport | null>(null)
  const [stems, setStems] = useState<Stem[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState('')
  const [separating, setSeparating] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [importName, setImportName] = useState('')
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [peak, setPeak] = useState(0)
  const [clipped, setClipped] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [activity, setActivity] = useState<string[]>([])
  const [analysisTick, setAnalysisTick] = useState(0)
  const stemsRef = useRef<Stem[]>([])
  const analysisBusy = useRef(false)
  const duration = transport.current?.duration ?? 0
  const songs = useMemo(() =>
    [...new Map(stems.map(stem => [stem.song.id, stem.song])).values()], [stems])

  function refresh() {
    setPosition(transport.current?.position ?? 0)
    setPlaying(transport.current?.playing ?? false)
  }

  useEffect(() => {
    if (!playing) return
    let frame: number
    function update() {
      refresh()
      if (transport.current?.playing) frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  function update(next: Stem[]) {
    const current = stemsRef.current
    const old = transport.current
    const changed = current.length !== next.length || current.some((stem, i) =>
      stem.buffer !== next[i]?.buffer || stem.song.offset !== next[i]?.song.offset)
    if (changed && audio.current) {
      playbackRequest.current++
      const position = old?.position ?? 0
      const playing = old?.playing ?? false
      old?.pause()
      transport.current = new Transport(audio.current, next.map(stem => stem.buffer), next.map(stem => stem.song.offset), meter.current!.input)
      transport.current.setMix(next)
      transport.current.seek(position)
      if (playing && position < transport.current.duration) transport.current.play()
      refresh()
    } else old?.setMix(next)
    stemsRef.current = next
    setStems(next)
  }

  useEffect(() => {
    if (analysisBusy.current) return
    const current = stemsRef.current
    if (!current.length) return
    const songMap = new Map<string, Song>()
    for (const stem of current) {
      if (!songMap.has(stem.song.id)) songMap.set(stem.song.id, stem.song)
    }
    for (const song of songMap.values()) {
      const fingerprint = songFingerprint(current, song)
      if (song.analysis?.fingerprint === fingerprint) continue
      analysisBusy.current = true
      const songStems = current.filter(stem => stem.song.id === song.id)
      const analyzing = { ...song, analysis: { status: 'analyzing', fingerprint } as SongAnalysis }
      update(current.map(stem => stem.song.id === song.id ? { ...stem, song: analyzing } : stem))
      void requestSongAnalysis(songStems).then(result => {
        const latest = stemsRef.current
        const latestSong = latest.find(stem => stem.song.id === song.id)?.song
        if (!latestSong || songFingerprint(latest, latestSong) !== fingerprint) return
        const analysis: SongAnalysis = { status: 'ready', fingerprint, result }
        const updated = { ...latestSong, analysis }
        update(latest.map(stem => stem.song.id === song.id ? { ...stem, song: updated } : stem))
      }).catch(error => {
        const latest = stemsRef.current
        const latestSong = latest.find(stem => stem.song.id === song.id)?.song
        if (!latestSong || songFingerprint(latest, latestSong) !== fingerprint) return
        const message = error instanceof Error ? error.message : String(error)
        const analysis: SongAnalysis = { status: 'failed', fingerprint, error: message }
        const updated = { ...latestSong, analysis }
        setActivity(log => ['Analysis failed for ' + latestSong.name + ': ' + message, ...log])
        update(latest.map(stem => stem.song.id === song.id ? { ...stem, song: updated } : stem))
      }).finally(() => {
        analysisBusy.current = false
        setAnalysisTick(value => value + 1)
      })
      return
    }
  }, [stems, analysisTick])

  function changeAnalysis(songId: string, change: (analysis: SongAnalysis) => SongAnalysis) {
    const current = stemsRef.current
    const song = current.find(stem => stem.song.id === songId)?.song
    if (!song?.analysis) return
    const updated = { ...song, analysis: change(song.analysis) }
    update(current.map(stem => stem.song.id === songId ? { ...stem, song: updated } : stem))
  }

  function setManualBpm(songId: string, value: number | undefined) {
    changeAnalysis(songId, analysis => {
      const next = { ...analysis }
      if (value === undefined) delete next.manualBpm
      else next.manualBpm = value
      return next
    })
  }

  function setManualKey(songId: string, value: KeyInfo | undefined) {
    changeAnalysis(songId, analysis => {
      const next = { ...analysis }
      if (value === undefined) delete next.manualKey
      else next.manualKey = value
      return next
    })
  }

  function retryAnalysis(songId: string) {
    const current = stemsRef.current
    const song = current.find(stem => stem.song.id === songId)?.song
    if (!song) return
    const updated = { ...song, analysis: undefined }
    update(current.map(stem => stem.song.id === songId ? { ...stem, song: updated } : stem))
  }

  async function add(files: File[], sourceName?: string) {
    if (!files.length || loading) return
    setError('')
    playbackRequest.current++
    transport.current?.pause()
    refresh()
    const added: Stem[] = []
    const available = [...songs]
    const imported = new Map<string, Song>()
    const invalid = []
    try {
      const context = audio.current ??= new AudioContext()
      meter.current ??= await Meter.create(context, value => {
        setPeak(value)
        if (value >= 1) setClipped(true)
      })
      for (const file of files) {
        setLoading(file.name)
        try {
          if (!/\.wav$/i.test(file.name)) throw new Error()
          const buffer = await context.decodeAudioData(await file.arrayBuffer())
          const path = file.webkitRelativePath.split('/').slice(0, -1)
          const key = path.join('/')
          let song = imported.get(key)
          if (!song) {
            const folderName = path.at(-1)?.toLowerCase() === 'stems' ? path.at(-2) : path.at(-1)
            song = newSong(available, sourceName || folderName || 'Song ' + (available.length + 1))
            available.push(song)
            imported.set(key, song)
          }
          added.push({
            id: 'stem-' + (++stemSerial), name: file.name, buffer, song,
            sound: soundOf(file.name, [...stemsRef.current, ...added]),
            volume: 1, muted: false, solo: false,
          })
        } catch {
          invalid.push(file.name)
        }
      }
      if (invalid.length) setError('Could not open as WAV: ' + invalid.join(', '))
      if (added.length) {
        const next = [...stemsRef.current, ...added]
        transport.current = new Transport(context, next.map(stem => stem.buffer), next.map(stem => stem.song.offset), meter.current.input)
        transport.current.setMix(next)
        stemsRef.current = next
        setStems(next)
        refresh()
      }
    } catch {
      setError('Audio unavailable. Check your playback device and try again.')
    } finally {
      setLoading('')
    }
  }

  async function toggle() {
    const player = transport.current
    if (!player || loading) return
    const request = ++playbackRequest.current
    if (player.playing) player.pause()
    else {
      try {
        await audio.current!.resume()
        if (request !== playbackRequest.current) return
        player.play()
      } catch {
        setError('Playback failed. Check your audio device.')
      }
    }
    refresh()
  }

  function seek(seconds: number) {
    transport.current?.seek(seconds)
    refresh()
  }

  function importIndividual(files: File[]) {
    if (!files.length) return
    const first = files[0].name.replace(/\.wav$/i, '')
    const prefix = first.match(/^(.+?)\s*[-_–—]\s*(?:vocals|drums|bass|guitar|piano|other)$/i)?.[1]
    setImportName(prefix ?? '')
    setPendingFiles(files)
  }

  async function exportWav() {
    if (exporting || !audio.current) return
    const picker = (window as Window & { showSaveFilePicker?: (options: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker
    if (!picker) { setActivity(log => ['Export failed. Open the app in Chrome or Edge.', ...log]); return }
    let handle: FileSystemFileHandle
    try {
      handle = await picker.call(window, { suggestedName: 'sound-shenaniganz.wav',
        types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }] })
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setActivity(log => ['Export failed. ' + (e instanceof Error ? e.message : String(e)), ...log])
      return
    }
    try {
      setExporting(true)
      setActivity(log => ['Rendering ' + handle.name + '…', ...log])
      const wav = await renderMix(stems, audio.current.sampleRate)
      const output = await handle.createWritable()
      await output.write(wav)
      await output.close()
      setActivity(log => ['Saved ' + handle.name + '.', ...log.slice(1)])
    } catch (e) {
      setActivity(log => ['Export failed. ' + (e instanceof Error ? e.message : String(e)),
        ...log.filter(entry => !entry.startsWith('Rendering '))])
    } finally {
      setExporting(false)
    }
  }

  return <main className={playing ? 'playing' : ''} onDragOver={e => e.preventDefault()} onDrop={e => {
    e.preventDefault()
    if (!separating) importIndividual(Array.from(e.dataTransfer.files))
  }}>
    <input hidden type="file" accept=".wav" multiple ref={input} onChange={e => {
      importIndividual(Array.from(e.target.files ?? []))
      e.target.value = ''
    }} />
    {pendingFiles.length > 0 && <dialog ref={node => { if (node && !node.open) node.showModal() }}
      aria-label="Name source song" onCancel={() => setPendingFiles([])}>
      <form onSubmit={event => {
        event.preventDefault()
        const name = importName.trim()
        if (!name) return
        const files = pendingFiles
        setPendingFiles([])
        void add(files, name)
      }}>
        <h2>Name this song</h2>
        <p>Enter the source song name for these stems.</p>
        <label>Song name<input autoFocus required value={importName} onChange={event => setImportName(event.target.value)} /></label>
        <footer><button type="button" onClick={() => setPendingFiles([])}>Cancel</button>
          <button className="import" disabled={!importName.trim()}>Add stems</button></footer>
      </form>
    </dialog>}
    <input hidden type="file" aria-label="Stem folder" ref={node => {
      folder.current = node
      if (node) node.webkitdirectory = true
    }} onChange={e => {
      const files = Array.from(e.target.files ?? []).filter(file => /\.wav$/i.test(file.name))
      if (files.length) void add(files)
      else setError('No WAV stems found in this folder.')
      e.target.value = ''
    }} />
    <header>
      <div className="brand"><Orbit id="logo" /><div>Sound <span>Shenaniganz</span></div></div>
      {duration > 0 && <div className="header-art"><Ribbons compact /></div>}
      <button className="folder" disabled={!!loading || separating} onClick={() => folder.current?.click()}>
        <FolderOpen size={18} /> Add folder
      </button>
      <button className="import" disabled={!!loading || separating} onClick={() => input.current?.click()}>
        <Plus size={19} /> Add stems
      </button>
    </header>
    <Separation busy={separating || !!loading} setBusy={setSeparating} add={add} />
    <section className="transport" aria-label="Playback">
      <button aria-label="Return to start" disabled={!duration || !!loading} onClick={() => seek(0)}>
        <SkipBack fill="currentColor" size={19} />
      </button>
      <button className="play" disabled={!duration || !!loading} aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
        {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </button>
      <div className="time">{clock(position)}<span>.{digits(position * 100 % 100)}</span></div>
      <small>/ {clock(duration)}</small>
      <div className="output-meter" aria-label="Output level">
        <small>Output</small>
        <div role="meter" aria-label="Output peak" aria-valuemin={0} aria-valuemax={1}
          aria-valuenow={Math.min(1, peak)} aria-valuetext={peak > 0 ? (20 * Math.log10(peak)).toFixed(1) + ' dBFS' : 'Silence'}>
          <i style={{ width: Math.min(100, Math.max(0, (20 * Math.log10(peak || 0.0001) + 60) / 60 * 100)) + '%',
            background: peak >= 1 ? '#ff6189' : peak >= 0.7 ? '#ffe47f' : '#67f9de' }} />
        </div>
        {clipped && <button className="clip" onClick={() => setClipped(false)} title="Clear clipping warning">CLIP</button>}
      </div>
      <button className="export-button" disabled={!duration || exporting || !!loading || separating} onClick={exportWav}>
        {exporting ? 'Exporting…' : 'Export WAV'}
      </button>
      <div className="legend" aria-label="Source songs">
        {songs.map(song => <span key={song.id} title={song.name} style={{ color: song.color }}>{song.name}</span>)}
      </div>
      <div className="count"><Layers3 size={16} /><small>{stems.length} {stems.length === 1 ? 'stem' : 'stems'}</small></div>
      {duration > 0 && <div className="progress" aria-hidden="true" style={{ transform: 'scaleX(' + position / duration + ')' }} />}
    </section>
    {activity.length > 0 && <details open className="activity"><summary>Activity</summary>
      <ul>{activity.map((message, index) => <li key={index}>{message}</li>)}</ul>
    </details>}
    {error && <p role="alert">{error}</p>}
    {loading && !separating && <p role="status">Opening {loading}…</p>}
    {!duration ? <button className="empty" disabled={!!loading || separating} onClick={() => input.current?.click()}>
      <Ribbons />
      <Orbit id="record" />
      <strong>Drop WAV stems here</strong>
      <span>or click to select files from your computer</span>
    </button> : <>
      <AnalysisPanel songs={songs} onManualBpm={setManualBpm} onManualKey={setManualKey}
        onRetry={retryAnalysis} />
      <Mixer stems={stems} songs={songs} update={update} duration={duration} position={position} seek={seek}
        clock={clock} loading={!!loading || separating} />
    </>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
