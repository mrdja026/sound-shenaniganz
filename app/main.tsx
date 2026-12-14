import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AudioLines, FolderOpen, Pause, Play, SkipBack, Upload } from 'lucide-react'
import { Transport } from './transport'
import { Mixer, newSong, soundOf, type Stem, type Song } from './Mixer'
import { Separation } from './Separation'
import './style.css'

const digits = (n: number) => String(Math.floor(n)).padStart(2, '0')
const clock = (s: number) => digits(s / 60) + ':' + digits(s % 60)

function App() {
  const input = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const audio = useRef<AudioContext | null>(null)
  const playbackRequest = useRef(0)
  const transport = useRef<Transport | null>(null)
  const [stems, setStems] = useState<Stem[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState('')
  const [separating, setSeparating] = useState(false)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const duration = transport.current?.duration ?? 0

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
    transport.current?.setMix(next)
    setStems(next)
  }

  async function add(files: File[], sourceName?: string) {
    if (!files.length || loading) return
    setError('')
    playbackRequest.current++
    transport.current?.pause()
    refresh()
    const next = [...stems]
    const songs = [...new Set(stems.map(stem => stem.song))]
    const imported = new Map<string, Song>()
    const invalid = []
    try {
      const context = audio.current ??= new AudioContext()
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
            song = newSong(songs, sourceName || folderName || 'Song ' + (songs.length + 1))
            songs.push(song)
            imported.set(key, song)
          }
          next.push({ name: file.name, buffer, song, sound: soundOf(file.name, next), volume: 1, muted: false, solo: false })
        } catch {
          invalid.push(file.name)
        }
      }
      if (invalid.length) setError('Could not open as WAV: ' + invalid.join(', '))
      if (next.length > stems.length) {
        transport.current = new Transport(context, next.map(stem => stem.buffer))
        update(next)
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

  return <main onDragOver={e => e.preventDefault()} onDrop={e => {
    e.preventDefault()
    if (!separating) void add(Array.from(e.dataTransfer.files))
  }}>
    <input hidden type="file" accept=".wav" multiple ref={input} onChange={e => {
      void add(Array.from(e.target.files ?? []))
      e.target.value = ''
    }} />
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
      <div className="brand"><AudioLines size={34} strokeWidth={3} />Sound Shenaniganz</div>
      <button className="folder" disabled={!!loading || separating} onClick={() => folder.current?.click()}>
        <FolderOpen size={18} /> Add folder
      </button>
      <button className="import" disabled={!!loading || separating} onClick={() => input.current?.click()}>
        <FolderOpen size={18} /> Add stems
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
      <small className="count">{stems.length} {stems.length === 1 ? 'stem' : 'stems'}</small>
    </section>
    {error && <p role="alert">{error}</p>}
    {loading && !separating && <p role="status">Opening {loading}…</p>}
    {!duration ? <button className="empty" disabled={!!loading || separating} onClick={() => input.current?.click()}>
      <Upload size={34} /><strong>Drop WAV stems here</strong>
      <span>or click to select files from your computer</span>
    </button> :
    <Mixer stems={stems} update={update} duration={duration} position={position} seek={seek}
      clock={clock} loading={!!loading || separating} />}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
