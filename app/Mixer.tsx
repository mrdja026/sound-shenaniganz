import { useEffect, useState } from 'react'
import { AudioWaveform, Drum, Guitar, MicVocal, Pencil, Piano, Waves, Cable } from 'lucide-react'
import type { KeyInfo, SongAnalysis } from './analysis'
import { nudgeOffset, referenceBeatGrid, snapOffsetToGrid } from './beats'
import { level, type Mix } from './transport'
import { Waveform } from './Waveform'

const colors = ['#ff855f', '#7ad9bb', '#ac97fa', '#f9ce81', '#91bdf3', '#f398b7']
const sounds = ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other']
const icons = new Map(Object.entries({ Vocals: MicVocal, Drums: Drum, Bass: Waves, Guitar, Piano, Other: Cable }))
let songSerial = 0

export type TempoMatch = {
  status: 'processing' | 'applied' | 'failed' | 'stale'
  targetBpm: number
  sourceBpm: number
  ratio: number
  fingerprint: string
  referenceId: string
  referenceFingerprint: string
  previousOffset?: number
  appliedOffset?: number
  error?: string
}
export type KeyMatchScope = 'whole-song-except-drums' | 'vocals-only'
export type KeyMatch = {
  status: 'processing' | 'applied' | 'failed' | 'stale'
  scope: KeyMatchScope
  semitones: number
  targetKey: KeyInfo
  sourceKeyLabel: string
  referenceId: string
  targetSongId: string
  fingerprint: string
  targetFingerprint: string
  referenceFingerprint: string
  error?: string
}
export type Song = {
  id: string
  name: string
  color: string
  offset: number
  analysis?: SongAnalysis
  tempoMatch?: TempoMatch
  keyMatch?: KeyMatch
}
export type Stem = Mix & {
  id: string
  libraryStemId?: string
  librarySongId?: string
  name: string
  buffer: AudioBuffer
  originalBuffer: AudioBuffer
  song: Song
  sound: string
}

export function newSong(songs: Song[], name: string): Song {
  const used = new Set(songs.map(song => song.color))
  let color = colors.find(color => !used.has(color))
  for (let i = colors.length; !color; i++) {
    const candidate = 'hsl(' + (i * 137.51 % 360) + ' 75% 70%)'
    if (!used.has(candidate)) color = candidate
  }
  let label = name
  for (let i = 2; songs.some(song => song.name === label); i++) label = name + ' (' + i + ')'
  return { id: 'song-' + (++songSerial), name: label, color, offset: 0 }
}

export function soundOf(name: string, stems: Stem[]) {
  const base = name.replace(/\.wav$/i, '').trim()
  const words = base.toLowerCase().split(/[^a-z]+/)
  return sounds.find(sound => words.includes(sound.toLowerCase()))
    ?? stems.find(stem => stem.sound.toLowerCase() === base.toLowerCase())?.sound
    ?? (base || 'Other')
}

function Assignment({ stem, songs, groups, apply, close }: {
  stem: Stem, songs: Song[], groups: string[],
  apply: (song: Song, sound: string, rename: boolean) => void, close: () => void
}) {
  const [name, setName] = useState(stem.song.name)
  const [sound, setSound] = useState(stem.sound)
  const [all, setAll] = useState(false)

  return <dialog ref={node => {
    if (node && !node.open) node.showModal()
  }} aria-label="Assign stem" onCancel={close}>
    <form onSubmit={e => {
      e.preventDefault()
      const song = songs.find(song => song.name === name.trim())
        ?? (all ? { ...stem.song, name: name.trim() } : newSong(songs, name.trim()))
      apply(song, sound.trim(), all)
    }}>
      <h2>Assign stem</h2>
      <p>{stem.name}</p>
      <label>Song name<input list="songs" value={name} onChange={e => setName(e.target.value)} /></label>
      <datalist id="songs">{songs.map(song => <option key={song.name} value={song.name} />)}</datalist>
      <label className="all"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />
        Apply song name to all stems from {stem.song.name}</label>
      <label>Sound group<input list="sounds" value={sound} onChange={e => setSound(e.target.value)} /></label>
      <datalist id="sounds">{groups.map(group => <option key={group} value={group} />)}</datalist>
      <footer><button type="button" onClick={close}>Cancel</button>
        <button className="import" disabled={!name.trim() || !sound.trim()}>Apply</button></footer>
    </form>
  </dialog>
}

function SongManagement({ song, change, remove, snapOffset, close }: {
  song: Song, change: (offset: number) => void, remove: () => void,
  snapOffset: (offset: number) => number, close: () => void
}) {
  const [value, setValue] = useState(String(song.offset))
  return <dialog ref={node => { if (node && !node.open) node.showModal() }} aria-label={'Manage ' + song.name} onCancel={close}>
    <form onSubmit={event => {
      event.preventDefault()
      const offset = Number(value)
      if (Number.isFinite(offset) && offset >= 0) { change(snapOffset(offset)); close() }
    }}>
      <h2>{song.name}</h2>
      <label>Offset in seconds<input type="number" min="0" step="0.001" required value={value}
        onChange={event => setValue(event.target.value)} /></label>
      <p>All stems move together. Offsets snap to the beat grid while snapping is enabled. Removing a song keeps its files on disk.</p>
      <footer><button type="button" onClick={remove}>Remove song</button>
        <button type="button" onClick={close}>Cancel</button><button className="import">Apply offset</button></footer>
    </form>
  </dialog>
}

export function Mixer({ stems, songs, update, duration, position, seek, loading, clock }: {
  stems: Stem[], songs: Song[], update: (next: Stem[]) => void, duration: number, position: number,
  seek: (seconds: number) => void, loading: boolean, clock: (seconds: number) => string
}) {
  const [editing, edit] = useState<number | null>(null)
  const [managing, manage] = useState<Song | null>(null)
  const [snap, setSnap] = useState(true)
  const [drag, setDrag] = useState<{ song: Song, start: number, x: number, width: number, duration: number } | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const reference = songs[0]
  const grid = reference ? referenceBeatGrid(reference) : null
  function moveSong(song: Song, offset: number) {
    const nextOffset = Math.max(0, Math.round(offset * 1000) / 1000)
    const replacement = { ...song, offset: nextOffset }
    update(stems.map(stem => stem.song.id === song.id ? { ...stem, song: replacement } : stem))
  }
  function snapped(song: Song, offset: number) {
    return snap && reference ? snapOffsetToGrid(offset, song, reference) :
      Math.max(0, Math.round(offset * 1000) / 1000)
  }
  useEffect(() => {
    if (!drag) return
    let offset = drag.start
    function move(event: PointerEvent) {
      const raw = Math.max(0, drag!.start + (event.clientX - drag!.x) / drag!.width * drag!.duration)
      offset = snapped(drag!.song, raw)
      setPreview(offset)
    }
    function end() {
      moveSong(drag!.song, offset)
      setPreview(null)
      setDrag(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end) }
  }, [drag, snap, reference])
  const soloing = stems.some(stem => stem.solo)
  const groups = [...new Set([...sounds, ...stems.map(stem => stem.sound)])]
  const rows = stems.map((stem, index) => ({ stem, index }))
    .sort((a, b) => groups.indexOf(a.stem.sound) - groups.indexOf(b.stem.sound)
      || songs.indexOf(a.stem.song) - songs.indexOf(b.stem.song))
  function change(index: number, patch: Partial<Mix>) {
    update(stems.map((stem, i) => i === index ? { ...stem, ...patch } : stem))
  }
  return <><div className="song-management" aria-label="Song alignment">
    <div className="beat-toolbar">
      <button type="button" className="snap-toggle" aria-pressed={snap}
        aria-label="Snap offsets to beat grid" disabled={loading || !grid}
        onClick={() => setSnap(value => !value)}>
        Snap to beat grid {snap ? 'on' : 'off'}
      </button>
      <small>{grid ? grid.bpm.toFixed(1) + ' BPM · downbeat ' + grid.anchor.toFixed(2) + ' s' : 'No beat grid available'}</small>
    </div>
    {songs.map(song => <div className="song-alignment" key={song.id} style={{ color: song.color }}>
      <button disabled={loading} title={song.name} aria-label={'Manage ' + song.name} onClick={() => manage(song)}><span>{song.name}</span></button>
      <span aria-label={'Offset ' + song.name}>{(drag?.song.id === song.id ? preview ?? song.offset : song.offset).toFixed(2)} s</span>
      <div className="drag-track">
        <button disabled={loading} className="drag-song" aria-label={'Drag ' + song.name}
          title="Drag to align song" style={{ left: Math.min(100, 100 * (drag?.song.id === song.id ? preview ?? song.offset : song.offset) / duration) + '%' }}
          onPointerDown={event => { event.preventDefault(); setDrag({ song, start: song.offset, x: event.clientX, width: event.currentTarget.parentElement!.clientWidth, duration }) }}>↔</button>
      </div>
      <div className="nudge-controls">
        <button type="button" disabled={loading || !grid} aria-label={'Nudge ' + song.name + ' back one beat'}
          onClick={() => reference && moveSong(song, nudgeOffset(song.offset, reference, 'beat', -1))}>− beat</button>
        <button type="button" disabled={loading || !grid} aria-label={'Nudge ' + song.name + ' forward one beat'}
          onClick={() => reference && moveSong(song, nudgeOffset(song.offset, reference, 'beat', 1))}>+ beat</button>
        <button type="button" disabled={loading || !grid} aria-label={'Nudge ' + song.name + ' back one bar'}
          onClick={() => reference && moveSong(song, nudgeOffset(song.offset, reference, 'bar', -1))}>− bar</button>
        <button type="button" disabled={loading || !grid} aria-label={'Nudge ' + song.name + ' forward one bar'}
          onClick={() => reference && moveSong(song, nudgeOffset(song.offset, reference, 'bar', 1))}>+ bar</button>
      </div>
    </div>)}
  </div><section className="timeline" aria-label="Timeline">
    <div className="labels">
      <div className="mix-heading"><small>Sound / Song</small>
        {soloing && <button disabled={loading} onClick={() => update(stems.map(stem => ({ ...stem, solo: false })))}>
          Clear solos</button>}
      </div>
      {rows.map(({ stem, index }, i) => {
        const label = stem.song.name + ' ' + stem.name
        const percent = Math.round(stem.volume * 100)
        const Icon = icons.get(stem.sound) ?? AudioWaveform
        const first = rows[i - 1]?.stem.sound !== stem.sound
        return <div key={index} className="label" style={{ color: stem.song.color }}>
          <div className="instrument" title={stem.sound}>{first ? <Icon size={17} /> : <i />}</div>
          <div className="identity">
            {first && <small title={stem.sound}>{stem.sound}</small>}
            <button disabled={loading} title={'Assign ' + label} aria-label={'Assign ' + label} onClick={() => edit(index)}>
              <b>{stem.song.name}</b><Pencil size={12} />
            </button>
            <span title={stem.name}>{stem.name}</span>
          </div>
          <div className="controls">
            <button disabled={loading} className="mute" title="Mute" aria-label={'Mute ' + label} aria-pressed={stem.muted}
              onClick={() => change(index, { muted: !stem.muted })}>M</button>
            <button disabled={loading} className="solo" title="Solo" aria-label={'Solo ' + label} aria-pressed={stem.solo}
              onClick={() => change(index, { solo: !stem.solo })}>S</button>
            <input disabled={loading} type="range" aria-label={'Volume ' + label} min="0" max="150"
              value={percent} aria-valuetext={percent + '%'}
              style={{ backgroundSize: (percent / 1.5) + '% 100%' }}
              onChange={e => change(index, { volume: e.target.valueAsNumber / 100 })} />
            <span>{percent}%</span>
          </div>
        </div>
      })}
    </div>
    <div className="lanes">
      <div className="ruler">{Array.from({ length: 8 }, (_, i) =>
        <small key={i}>{clock(i * duration / 8)}</small>)}</div>
      {rows.map(({ stem, index }) => <div className="row" key={index}
        style={{ color: stem.song.color, opacity: level(stem, soloing) ? 1 : 0.22 }}>
        <div style={{ marginLeft: 100 * stem.song.offset / duration + '%', width: 100 * (duration - stem.song.offset) / duration + '%', height: '100%' }}>
          <Waveform key={stem.song.color} buffer={stem.buffer} name={stem.name} duration={duration - stem.song.offset} />
        </div>
      </div>)}
      <div className="head" style={{ left: position * 100 / duration + '%' }} />
      <input type="range" aria-label="Seek" aria-valuetext={clock(position)}
        min={0} max={duration} step="any" value={position} disabled={loading}
        onChange={e => seek(e.target.valueAsNumber)} />
    </div>
    {editing !== null && <Assignment stem={stems[editing]} songs={songs} groups={groups}
      close={() => edit(null)} apply={(song, sound, all) => {
        const selected = stems[editing]
        const group = groups.find(group => group.toLowerCase() === sound.toLowerCase()) ?? sound
        update(stems.map(stem => {
          if (stem === selected) return { ...stem, song, sound: group }
          if (all && stem.song === selected.song) return { ...stem, song }
          return stem
        }))
        edit(null)
      }} />}
  </section>
  {managing && <SongManagement song={managing} snapOffset={offset => snapped(managing, offset)}
    close={() => manage(null)}
    change={offset => moveSong(managing, offset)}
    remove={() => { update(stems.filter(stem => stem.song.id !== managing.id)); manage(null) }} />}
  </>
}
