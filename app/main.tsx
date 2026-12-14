import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AudioLines, FolderOpen, Pause, Play, SkipBack, Upload } from 'lucide-react'
import { Transport } from './transport'
import { Waveform } from './Waveform'
import { Separation } from './Separation'
import './style.css'

const colors = ['#ff855f', '#f9ce81', '#ac97fa', '#7ad9bb', '#91bdf3', '#f398b7']
const stemColor = (index: number) => colors[index % colors.length]
const digits = (n: number) => String(Math.floor(n)).padStart(2, '0')
const clock = (s: number) => digits(s / 60) + ':' + digits(s % 60)

type Stem = { name: string, buffer: AudioBuffer }

function App() {
  const input = useRef<HTMLInputElement>(null)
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

  async function add(files: File[]) {
    if (!files.length || loading) return
    setError('')
    playbackRequest.current++
    transport.current?.pause()
    refresh()
    const next = [...stems]
    const invalid = []
    try {
      const context = audio.current ??= new AudioContext()
      for (const file of files) {
        setLoading(file.name)
        try {
          if (!/\.wav$/i.test(file.name)) throw new Error()
          const buffer = await context.decodeAudioData(await file.arrayBuffer())
          next.push({ name: file.name, buffer })
        } catch {
          invalid.push(file.name)
        }
      }
      if (invalid.length) setError('Could not open as WAV: ' + invalid.join(', '))
      if (next.length > stems.length) {
        transport.current = new Transport(context, next.map(stem => stem.buffer))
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

  return <main onDragOver={e => e.preventDefault()} onDrop={e => {
    e.preventDefault()
    if (!separating) void add(Array.from(e.dataTransfer.files))
  }}>
    <input hidden type="file" accept=".wav" multiple ref={input} onChange={e => {
      void add(Array.from(e.target.files ?? []))
      e.target.value = ''
    }} />
    <header>
      <div className="brand"><AudioLines size={34} strokeWidth={3} />Sound Shenaniganz</div>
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
    <section className="timeline" aria-label="Timeline">
      <div className="labels">
        <small>Stem</small>
        {stems.map(({ name }, i) => <div className="label" key={i} style={{ color: stemColor(i) }}>
          <small>{digits(i + 1)}</small><b title={name}>{name}</b>
        </div>)}
      </div>
      <div className="lanes">
        <div className="ruler">{Array.from({ length: 8 }, (_, i) =>
          <small key={i}>{clock(i * duration / 8)}</small>)}</div>
        {stems.map((stem, i) => <div className="row" key={i} style={{ color: stemColor(i) }}>
          <Waveform {...stem} duration={duration} />
        </div>)}
        <div className="head" style={{ left: position * 100 / duration + '%' }} />
        <input type="range" aria-label="Seek" aria-valuetext={clock(position)}
          min={0} max={duration} step="any" value={position} disabled={!!loading}
          onChange={e => seek(e.target.valueAsNumber)} />
      </div>
    </section>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
