import { useEffect, useRef, useState } from 'react'
import { AudioWaveform, Drum, Guitar, MicVocal, Pencil, Piano, Waves, Cable } from 'lucide-react'
import type { KeyInfo, SongAnalysis } from './analysis'
import { nudgeOffset, referenceBeatGrid, snapOffsetToGrid } from './beats'
import { level, type ClipRange, type Mix } from './transport'
import { Waveform } from './Waveform'
import { clipsOverlap, effectiveClip, sourceClips, tempoRatio } from './clipMapping'

const colors = ['#ff855f', '#7ad9bb', '#ac97fa', '#f9ce81', '#91bdf3', '#f398b7']
const sounds = ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other']
const icons = new Map(Object.entries({ Vocals: MicVocal, Drums: Drum, Bass: Waves, Guitar, Piano, Other: Cable }))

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
  clips?: ClipRange[]
  sourceFile?: File
  sourceDuration?: number
  unavailable?: { reason: string, saved: unknown }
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
  return { id: 'song-' + crypto.randomUUID(), name: label, color, offset: 0 }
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

function ClipEditor({ stem, clip, snapEnabled, normalize, save, split, duplicate, remove, close }: {
  stem: Stem, clip: ClipRange, save: (clip: ClipRange) => boolean, split: (time: number) => void,
  snapEnabled: boolean, normalize: (clip: ClipRange) => ClipRange, duplicate: () => void, remove: () => void, close: () => void
}) {
  const [start, setStart] = useState(String(clip.start))
  const [sourceStart, setSourceStart] = useState(String(clip.sourceStart))
  const [sourceEnd, setSourceEnd] = useState(String(clip.sourceEnd))
  const [splitAt, setSplitAt] = useState(String((clip.sourceStart + clip.sourceEnd) / 2))
  const [error, setError] = useState('')
  return <dialog ref={node => { if (node && !node.open) node.showModal() }} aria-label={'Edit clip ' + stem.name} onCancel={close}>
    <form onSubmit={event => {
      event.preventDefault()
      const requested = { start: Number(start), sourceStart: Number(sourceStart), sourceEnd: Number(sourceEnd) }
      const next = normalize(requested)
      if (!Object.values(next).every(Number.isFinite) || next.start < 0 || next.sourceStart < 0 || next.sourceEnd <= next.sourceStart || next.sourceEnd > stem.originalBuffer.duration || !save(next)) {
        setError('Choose a valid source range and a timeline position that does not overlap another clip.'); return
      }
      close()
    }}>
      <h2>Edit {stem.name}</h2>
      {snapEnabled && <p>Changed timeline and end edges snap to the reference beat grid.</p>}
      <label>Timeline start (seconds)<input aria-label="Clip timeline start" type="number" min="0" step="any" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>Source start (seconds)<input aria-label="Clip source start" type="number" min="0" step="any" value={sourceStart} onChange={e => setSourceStart(e.target.value)} /></label>
      <label>Source end (seconds)<input aria-label="Clip source end" type="number" min="0" step="any" value={sourceEnd} onChange={e => setSourceEnd(e.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <label>Split at source time<input aria-label="Split source time" type="number" min="0" step="any" value={splitAt} onChange={e => setSplitAt(e.target.value)} /></label>
      <button type="button" onClick={() => { const time = Number(splitAt); if (time > clip.sourceStart && time < clip.sourceEnd) { split(time); close() } else setError('Choose a split point inside the clip.') }}>Split</button>
      <button type="button" onClick={() => { duplicate(); close() }}>Duplicate</button>
      <button type="button" onClick={() => { remove(); close() }}>Delete clip</button>
      <footer><button type="button" onClick={close}>Cancel</button><button type="submit">Apply</button></footer>
    </form>
  </dialog>
}

export function Mixer({ stems, songs, update, arrange, duration, position, seek, loading, clock, saveWorkspace, saveDisabled, workspaceStatus }: {
  stems: Stem[], songs: Song[], update: (next: Stem[]) => void, duration: number, position: number,
  arrange: (next: Stem[]) => void,
  seek: (seconds: number) => void, loading: boolean, clock: (seconds: number) => string, saveWorkspace: () => void, saveDisabled: boolean, workspaceStatus: string
}) {
  const [editing, edit] = useState<number | null>(null)
  const [managing, manage] = useState<Song | null>(null)
  const [snap, setSnap] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [transportHeight, setTransportHeight] = useState(86)
  const viewport = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ song: Song, start: number, x: number, width: number, duration: number } | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const [clipEditing, setClipEditing] = useState<{ stem: number, clip: number } | null>(null)
  const [selectedClip, setSelectedClip] = useState<{ stemId: string, index: number } | null>(null)
  const [clipDrag, setClipDrag] = useState<{ stem: number, index: number, mode: 'move' | 'left' | 'right', x: number, width: number, clip: ClipRange, clips: ClipRange[] } | null>(null)
  const [clipPreview, setClipPreview] = useState<ClipRange | null>(null)
  const [clipNotice, setClipNotice] = useState('')
  const latestStems = useRef(stems)
  latestStems.current = stems
  const reference = songs[0]
  const grid = reference ? referenceBeatGrid(reference) : null
  useEffect(() => {
    const element = document.querySelector('.transport')
    if (!element) return
    const observer = new ResizeObserver(() => setTransportHeight(element.getBoundingClientRect().height))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  function moveSong(song: Song, offset: number) {
    if (stems.some(stem => stem.song.id === song.id && stem.unavailable)) return
    const nextOffset = Math.max(0, Math.round(offset * 1000) / 1000)
    const replacement = { ...song, offset: nextOffset }
    const delta = nextOffset - song.offset
    if (stems.some(stem => stem.song.id === song.id && stem.clips?.some(clip => clip.start + delta < 0))) return
    if (delta !== 0) arrange(stems.map(stem => stem.song.id === song.id ? { ...stem, song: replacement, clips: stem.clips?.map(clip => ({ ...clip, start: clip.start + delta })) } : stem))
  }
  function snapped(song: Song, offset: number) {
    return snap && reference ? snapOffsetToGrid(offset, song, reference) :
      Math.max(0, Math.round(offset * 1000) / 1000)
  }
  function snapClipTime(time: number) {
    if (!snap || !grid || !reference) return time
    const anchor = reference.offset + grid.anchor
    return Math.round((anchor + Math.round((time - anchor) / grid.beat) * grid.beat) * 1000) / 1000
  }
  function editClip(stem: Stem, original: ClipRange, clips: ClipRange[], index: number, mode: 'move' | 'left' | 'right', delta: number): ClipRange {
    const ratio = tempoRatio(stem)
    const mapped = effectiveClip(original, ratio, stem.buffer.sampleRate)
    const length = mapped.sourceEnd - mapped.sourceStart
    const others = clips.filter((_, i) => i !== index)
    const end = (item: ClipRange) => { const effective = effectiveClip(item, ratio, stem.buffer.sampleRate); return item.start + effective.sourceEnd - effective.sourceStart }
    const previousEnd = Math.max(0, ...others.filter(item => end(item) <= original.start + 1e-8).map(end))
    const nextStart = Math.min(Infinity, ...others.filter(item => item.start >= original.start + length - 1e-8).map(item => item.start))
    if (mode === 'move') return { ...original, start: Math.max(previousEnd, Math.min(nextStart - length, snapClipTime(original.start + delta))) }
    if (mode === 'left') {
      const shift = Math.max(previousEnd - original.start, -original.sourceStart / ratio, Math.min((original.sourceEnd - original.sourceStart - 0.001) / ratio, snapClipTime(original.start + delta) - original.start))
      return { ...original, start: original.start + shift, sourceStart: original.sourceStart + shift * ratio }
    }
    const timelineEnd = original.start + length
    const shift = Math.max((original.sourceStart - original.sourceEnd + 0.001) / ratio, Math.min((stem.originalBuffer.duration - original.sourceEnd) / ratio, nextStart - timelineEnd, snapClipTime(timelineEnd + delta) - timelineEnd))
    return { ...original, sourceEnd: original.sourceEnd + shift * ratio }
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
  useEffect(() => {
    if (!clipDrag) return
    let next = clipDrag.clip
    function move(event: PointerEvent) {
      const drag = clipDrag!
      const delta = (event.clientX - drag.x) / drag.width * duration
      next = editClip(stems[drag.stem], drag.clip, drag.clips, drag.index, drag.mode, delta)
      setClipPreview(next)
    }
    function end() {
      const drag = clipDrag!
      const latest = latestStems.current
      const originalStem = stems[drag.stem]
      const stem = latest.find(item => item.id === originalStem.id)
      const currentClips = stem ? sourceClips(stem) : []
      const matching = stem?.song.tempoMatch?.status === 'processing' || stem?.song.keyMatch?.status === 'processing'
      const nextClips = currentClips.map((clip, n) => n === drag.index ? next : clip)
      const sameMatch = stem && stem.buffer === originalStem.buffer &&
        JSON.stringify(stem.song.tempoMatch) === JSON.stringify(originalStem.song.tempoMatch) &&
        JSON.stringify(stem.song.keyMatch) === JSON.stringify(originalStem.song.keyMatch)
      if (next !== drag.clip && stem && !matching && sameMatch && JSON.stringify(currentClips) === JSON.stringify(drag.clips) && !clipsOverlap({ ...stem, clips: nextClips }, tempoRatio(stem)))
        arrange(latest.map(item => item.id === stem.id ? { ...item, clips: nextClips } : item))
      else if (next !== drag.clip) setClipNotice('The passage changed while you were dragging. Please try again.')
      setClipDrag(null)
      setClipPreview(null)
    }
    function cancel() { setClipDrag(null); setClipPreview(null) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', cancel)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', cancel) }
  }, [clipDrag])
  const soloing = stems.some(stem => stem.solo)
  const groups = [...new Set([...sounds, ...stems.map(stem => stem.sound)])]
  const rows = stems.map((stem, index) => ({ stem, index }))
    .sort((a, b) => groups.indexOf(a.stem.sound) - groups.indexOf(b.stem.sound)
      || songs.indexOf(a.stem.song) - songs.indexOf(b.stem.song))
  const selected = selectedClip && stems.some(stem => stem.id === selectedClip.stemId && selectedClip.index < (stem.clips?.length ?? 1))
    ? selectedClip : rows[0] ? { stemId: rows[0].stem.id, index: 0 } : null
  function change(index: number, patch: Partial<Mix>) {
    update(stems.map((stem, i) => i === index ? { ...stem, ...patch } : stem))
  }
  return <>{clipNotice && <p role="alert">{clipNotice} <button onClick={() => setClipNotice('')}>Dismiss</button></p>}<div className="song-management" aria-label="Song alignment">
    {songs.map(song => <div className="song-alignment" key={song.id} style={{ color: song.color }}>
      <button disabled={loading || stems.some(stem => stem.song.id === song.id && stem.unavailable)} title={song.name} aria-label={'Manage ' + song.name} onClick={() => manage(song)}><span>{song.name}</span></button>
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
  </div><div className="timeline-zoom" aria-label="Timeline zoom" style={{ top: transportHeight }}>
    <button type="button" className="snap-toggle" aria-pressed={snap}
      aria-label="Snap offsets to beat grid" disabled={loading || !grid}
      onClick={() => setSnap(value => !value)}>Snap to beat grid {snap ? 'on' : 'off'}</button>
    <small>{grid ? grid.bpm.toFixed(1) + ' BPM · downbeat ' + grid.anchor.toFixed(2) + ' s' : 'No beat grid available'}</small>
    <button type="button" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(value => Math.max(1, value / 2))}>−</button>
    <span aria-live="polite">{zoom}×</span>
    <button type="button" aria-label="Zoom in" disabled={zoom >= 16} onClick={() => setZoom(value => Math.min(16, value * 2))}>+</button>
    <button type="button" onClick={() => { setZoom(1); if (viewport.current) viewport.current.scrollLeft = 0 }}>Full arrangement</button>
    <button type="button" disabled={saveDisabled} onClick={saveWorkspace}>Save arrangement</button>
    <span aria-live="polite">{workspaceStatus}</span>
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
            <button disabled={loading || !!stem.unavailable} title={'Assign ' + label} aria-label={'Assign ' + label} onClick={() => edit(index)}>
              <b>{stem.song.name}</b><Pencil size={12} />
            </button>
            <span title={stem.name}>{stem.unavailable ? stem.unavailable.reason + ': ' : ''}{stem.name}</span>
            {stem.unavailable && !stem.clips && !stem.sourceDuration && <small>Passage duration unknown</small>}
          </div>
          <div className="controls">
            <button disabled={loading || !!stem.unavailable} className="mute" title="Mute" aria-label={'Mute ' + label} aria-pressed={stem.muted}
              onClick={() => change(index, { muted: !stem.muted })}>M</button>
            <button disabled={loading || !!stem.unavailable} className="solo" title="Solo" aria-label={'Solo ' + label} aria-pressed={stem.solo}
              onClick={() => change(index, { solo: !stem.solo })}>S</button>
            <input disabled={loading || !!stem.unavailable} type="range" aria-label={'Volume ' + label} min="0" max="150"
              value={percent} aria-valuetext={percent + '%'}
              style={{ backgroundSize: (percent / 1.5) + '% 100%' }}
              onChange={e => change(index, { volume: e.target.valueAsNumber / 100 })} />
            <span>{percent}%</span>
          </div>
        </div>
      })}
    </div>
    <div className="lanes-viewport" ref={viewport} aria-label="Timeline viewport" tabIndex={0}>
    <div className="lanes" style={{ width: zoom * 100 + '%' }}>
      <div className="ruler">{Array.from({ length: 8 }, (_, i) =>
        <small key={i}>{clock(i * duration / 8)}</small>)}</div>
      {rows.map(({ stem, index }) => <div className="row" key={index}
        style={{ color: stem.song.color, opacity: level(stem, soloing) ? 1 : 0.22 }}>
        {sourceClips(stem).map((clip, clipIndex) => {
          const shown = effectiveClip(clipDrag?.stem === index && clipDrag.index === clipIndex && clipPreview ? clipPreview : clip, tempoRatio(stem), stem.buffer.sampleRate)
          const matchingActive = stem.song.tempoMatch?.status === 'processing' || stem.song.keyMatch?.status === 'processing'
          const isSelected = selected?.stemId === stem.id && selected.index === clipIndex
          return <div key={clipIndex} style={{ position: 'absolute', left: 100 * shown.start / duration + '%', width: 100 * (shown.sourceEnd - shown.sourceStart) / duration + '%', height: '100%' }}>
          {stem.unavailable || clip.sourceEnd > stem.originalBuffer.duration
            ? <span role="img" aria-label={'Unavailable passage ' + stem.name + ', source ' + clip.sourceStart + ' to ' + clip.sourceEnd + ' seconds'}>Unavailable</span>
            : <Waveform buffer={stem.buffer} name={stem.name} sourceStart={shown.sourceStart} sourceEnd={shown.sourceEnd} duration={shown.sourceEnd - shown.sourceStart} />}
          <button type="button" className="clip-select" aria-label={'Select passage ' + (clipIndex + 1) + ' ' + stem.name} aria-pressed={isSelected}
            onClick={event => {
              setSelectedClip({ stemId: stem.id, index: clipIndex })
              if (event.detail > 0 && !loading) {
                const row = event.currentTarget.closest('.row')!.getBoundingClientRect()
                seek(Math.max(0, Math.min(duration, (event.clientX - row.left) / row.width * duration)))
              }
            }} />
          {isSelected && !stem.unavailable && clip.sourceEnd <= stem.originalBuffer.duration && <>
          {(['left', 'move', 'right'] as const).map(mode => <button key={mode} type="button" disabled={loading} className={'clip-handle ' + mode} aria-label={(mode === 'move' ? 'Move ' : mode === 'left' ? 'Trim start ' : 'Trim end ') + stem.name} title={matchingActive ? 'Wait for matching to finish' : 'Drag or use arrow keys to ' + mode} onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            if (matchingActive) { setClipNotice('Wait for matching to finish before editing this passage.'); return }
            const clips = sourceClips(stem)
            const step = snap && grid ? grid.beat : event.shiftKey ? 1 : 0.01
            const next = editClip(stem, clip, clips, clipIndex, mode, (event.key === 'ArrowLeft' ? -1 : 1) * step)
            const nextClips = clips.map((value, n) => n === clipIndex ? next : value)
            if (clipsOverlap({ ...stem, clips: nextClips }, tempoRatio(stem))) { setClipNotice('The passage would overlap another passage.'); return }
            if (JSON.stringify(next) !== JSON.stringify(clip)) arrange(stems.map(item => item.id === stem.id ? { ...item, clips: nextClips } : item))
          }} onPointerDown={event => {
            event.preventDefault()
            if (matchingActive) { setClipNotice('Wait for matching to finish before editing this passage.'); return }
            const row = event.currentTarget.closest('.row')!
            setClipDrag({ stem: index, index: clipIndex, mode, x: event.clientX, width: row.getBoundingClientRect().width, clip, clips: stem.clips ?? [clip] })
          }}>{mode === 'move' ? '↔' : '▏'}</button>)}
          <button type="button" disabled={loading} className="clip-edit" aria-label={'Edit passage ' + stem.name} onClick={() => {
            if (matchingActive) { setClipNotice('Wait for matching to finish before editing this passage.'); return }
            setClipEditing({ stem: index, clip: clipIndex })
          }} title={matchingActive ? 'Wait for matching to finish' : 'Edit passage'}>Edit</button>
          </>}
        </div>})}
      </div>)}
      <div className="head" style={{ left: position * 100 / duration + '%' }} />
      <input type="range" aria-label="Seek" aria-valuetext={clock(position)}
        min={0} max={duration} step="any" value={position} disabled={loading}
        onChange={e => seek(e.target.valueAsNumber)} />
    </div></div>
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
    {clipEditing && (() => {
      const { stem: index, clip: clipIndex } = clipEditing
      const stem = stems[index]
      const clips = sourceClips(stem)
      const clip = clips[clipIndex]
      if (!clip) return null
      const matching = stem.song.tempoMatch?.status === 'processing' || stem.song.keyMatch?.status === 'processing'
      if (matching) return <dialog open aria-label={'Edit clip ' + stem.name}><p>Wait for matching to finish before editing this passage.</p><button onClick={() => setClipEditing(null)}>Close</button></dialog>
      const replace = (next: ClipRange[]) => arrange(next.length ? stems.map((item, i) => i === index ? { ...item, clips: next } : item) : stems.filter((_, i) => i !== index))
      return <ClipEditor stem={stem} clip={clip} snapEnabled={snap && !!grid} close={() => setClipEditing(null)} normalize={requested => {
        if (!snap || !grid || !Object.values(requested).every(Number.isFinite)) return requested
        const next = { ...requested }
        const ratio = tempoRatio(stem)
        if (requested.start !== clip.start || requested.sourceStart !== clip.sourceStart) next.start = snapClipTime(requested.start)
        if (requested.sourceEnd !== clip.sourceEnd) {
          const mapped = effectiveClip(next, ratio, stem.buffer.sampleRate)
          const end = next.start + mapped.sourceEnd - mapped.sourceStart
          next.sourceEnd = Math.round((next.sourceEnd + (snapClipTime(end) - end) * ratio) * 1e9) / 1e9
        } else if (requested.sourceStart !== clip.sourceStart) {
          const mapped = effectiveClip(next, ratio, stem.buffer.sampleRate)
          const end = next.start + mapped.sourceEnd - mapped.sourceStart
          next.sourceStart = Math.round((next.sourceStart - (snapClipTime(end) - end) * ratio) * 1e9) / 1e9
        }
        return next
      }} save={next => {
        if (clipsOverlap({ ...stem, clips: clips.map((item, i) => i === clipIndex ? next : item) }, tempoRatio(stem))) return false
        replace(clips.map((item, i) => i === clipIndex ? next : item)); return true
      }} split={time => { const first = effectiveClip({ ...clip, sourceEnd: time }, tempoRatio(stem), stem.buffer.sampleRate); replace([...clips.slice(0, clipIndex), { ...clip, sourceEnd: time }, { ...clip, sourceStart: time, start: clip.start + first.sourceEnd - first.sourceStart }, ...clips.slice(clipIndex + 1)]) }}
      duplicate={() => { const end = Math.max(...clips.map(item => { const current = effectiveClip(item, tempoRatio(stem), stem.buffer.sampleRate); return item.start + current.sourceEnd - current.sourceStart })); replace([...clips, { ...clip, start: end }]) }}
      remove={() => replace(clips.filter((_, i) => i !== clipIndex))} />
    })()}
  </section>
  {managing && <SongManagement song={managing} snapOffset={offset => snapped(managing, offset)}
    close={() => manage(null)}
    change={offset => moveSong(managing, offset)}
    remove={() => { update(stems.filter(stem => stem.song.id !== managing.id)); manage(null) }} />}
  </>
}
