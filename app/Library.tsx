import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Music2, SlidersHorizontal } from 'lucide-react'
import { LibraryImport } from './LibraryImport'
import { effectiveBpm, effectiveKey, KEY_OPTIONS, keyByLabel, requestSongAnalysis, type SongAnalysis } from './analysis'

export type LibraryStem = { id: string, name: string, kind?: string, missing?: boolean, changed?: boolean, excluded?: boolean, contentHash?: string, replacementHistory?: string[] }
export type LibrarySong = { id: string, name: string, artist?: string, duration?: number, fingerprint?: string, analysis?: SongAnalysis, analysisError?: string, excluded?: boolean, stems: LibraryStem[], unidentified?: LibraryStem[] }

function BpmCorrection({ song, save }: { song: LibrarySong, save: (value: number | undefined) => void }) {
  const current = song.analysis?.manualBpm
  const [value, setValue] = useState(current === undefined ? '' : String(current))
  useEffect(() => { setValue(current === undefined ? '' : String(current)) }, [current])
  return <input aria-label={'Library BPM correction for ' + song.name} type="number" min="1" max="400" value={value} onChange={e => setValue(e.target.value)} onBlur={() => {
    const number = Number(value)
    const next = value && number > 0 && number <= 400 ? number : undefined
    if (next !== current) save(next)
  }} />
}

export function Library({ add, busy, revision, onSongs, retry, onCorrection }: {
  add: (song: LibrarySong, stems: LibrarySong['stems']) => Promise<void>, busy: boolean, revision: number, onSongs: (songs: LibrarySong[]) => void, retry?: { id: string, serial: number },
  onCorrection: (id: string, change: Partial<SongAnalysis>) => Promise<void>
}) {
  const [songs, setSongs] = useState<LibrarySong[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [management, setManagement] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<string>()
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [assignments, setAssignments] = useState<Record<string, string>>({})
  const [refresh, setRefresh] = useState(0)
  const [working, setWorking] = useState<string>()
  const running = useRef(false)
  useEffect(() => {
    let active = true
    fetch('/api/library', { headers: { 'X-Stem-Request': '1' } }).then(async response => {
      if (!response.ok) throw new Error(await response.text())
      return response.json() as Promise<{ songs: LibrarySong[] }>
    }).then(data => { if (active) setSongs(data.songs) }).catch(e => { if (active) setError(e instanceof Error ? e.message : String(e)) })
    return () => { active = false }
  }, [revision, refresh])
  useEffect(() => { onSongs(songs) }, [songs, onSongs])
  useEffect(() => {
    if (!retry) return
    setRefresh(value => value + 1)
    setSongs(items => items.map(item => item.id === retry.id && item.analysis ? { ...item, analysis: { ...item.analysis, fingerprint: '' } } : item))
  }, [retry])
  useEffect(() => {
    if (running.current) return
    const song = songs.find(item => !item.excluded && item.fingerprint && [...item.stems, ...(item.unidentified ?? [])].some(stem => !stem.missing && !stem.excluded) &&
      (!item.analysis || item.analysis.fingerprint !== item.fingerprint))
    if (!song || !song.fingerprint) return
    running.current = true
    setWorking(song.id)
    const fingerprint = song.fingerprint
    void (async () => {
      let context: AudioContext | undefined
      let analysis: SongAnalysis
      try {
        context = new AudioContext()
        const allStems = [...song.stems, ...(song.unidentified ?? []).map(stem => ({ ...stem, kind: 'Other' }))].filter(stem => !stem.missing && !stem.excluded)
        const stems = await Promise.all(allStems.map(async stem => {
          const response = await fetch('/api/library/stems/' + encodeURIComponent(stem.id), { headers: { 'X-Stem-Request': '1' } })
          if (!response.ok) throw new Error('Could not read ' + stem.name)
          return { sound: stem.kind ?? stem.name.replace(/\.wav$/i, ''), buffer: await context!.decodeAudioData(await response.arrayBuffer()) }
        }))
        const result = await requestSongAnalysis(stems)
        analysis = { status: 'ready', fingerprint, result, manualBpm: song.analysis?.manualBpm, manualKey: song.analysis?.manualKey }
      } catch (error) {
        analysis = { status: 'failed', fingerprint, error: error instanceof Error ? error.message : String(error), manualBpm: song.analysis?.manualBpm, manualKey: song.analysis?.manualKey }
      } finally { await context?.close() }
      const response = await fetch('/api/library/songs/' + song.id + '/analysis', {
        method: 'PUT', headers: { 'X-Stem-Request': '1', 'Content-Type': 'application/json', 'X-Preserve-Corrections': '1' }, body: JSON.stringify(analysis),
      })
      if (response.status === 409) {
        setSongs(items => items.map(item => item.id === song.id ? { ...item, analysis: { ...item.analysis, status: 'failed', fingerprint, error: 'Audio changed during analysis.' } } : item))
        setRefresh(value => value + 1); return
      }
      if (!response.ok) throw new Error('Could not save analysis')
      setSongs(items => items.map(item => item.id === song.id && item.fingerprint === fingerprint ? { ...item, analysis } : item))
      setRefresh(value => value + 1)
    })().catch(e => {
      const message = e instanceof Error ? e.message : String(e)
      setSongs(items => items.map(item => item.id === song.id && item.fingerprint === fingerprint ? { ...item, analysis: { ...item.analysis, status: 'failed', fingerprint, error: message } } : item))
    }).finally(() => {
      running.current = false
      setWorking(undefined)
    })
  }, [songs, working])
  async function saveCorrection(song: LibrarySong, change: Partial<SongAnalysis>) {
    if (!song.analysis || !song.fingerprint || working === song.id) return
    await onCorrection(song.id, change)
    setSongs(items => items.map(item => item.id === song.id ? { ...item, analysis: { ...item.analysis!, ...change } } : item))
  }
  async function exclude(type: 'songs' | 'stems', id: string, excluded: boolean) {
    const response = await fetch('/api/library/' + type + '/' + id + '/exclusion', { method: 'PUT', headers: { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ excluded }) })
    if (!response.ok) throw new Error(await response.text() || 'Could not update library')
    setError('')
    setRefresh(value => value + 1)
  }
  async function deleteAudio(type: 'songs' | 'stems', id: string, name: string, stems: LibraryStem[]) {
    if (!window.confirm('Permanently delete library audio for ' + name + '? Saved workspaces using it will need recovery. Other files will not be deleted.')) return
    const hashes = Object.fromEntries(stems.map(stem => [stem.id, stem.contentHash]))
    const response = await fetch('/api/library/' + type + '/' + id + '/delete', { method: 'POST', headers: { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmed: true, hashes }) })
    if (!response.ok) throw new Error(await response.text() || 'Could not delete library audio')
    const result = await response.json() as { deleted: string[], failed: string[] }
    setError('')
    setNotice(result.deleted.map(name => 'Deleted ' + name).join('. ') + (result.failed.length ? ' Could not delete: ' + result.failed.join('; ') : ''))
    setRefresh(value => value + 1)
  }
  async function relink(song: LibrarySong, stem: LibraryStem, file: File) {
    const bytes = await file.arrayBuffer()
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
    const different = !stem.contentHash || stem.contentHash !== hash
    const headers: Record<string, string> = { 'X-Stem-Request': '1', 'X-Confirm-Relink': '1' }
    if (different) {
      const context = new AudioContext()
      let duration: number
      try { duration = (await context.decodeAudioData(bytes.slice(0))).duration } finally { await context.close() }
      const response = await fetch('/api/workspaces', { headers: { 'X-Stem-Request': '1' } })
      if (!response.ok) throw new Error('Could not check affected workspaces; replacement was not applied.')
      const store = await response.json() as { revision?: number, workspaces: { name: string, stems: { libraryStemId?: string, clips?: { sourceEnd: number }[] }[] }[] }
      const affected = store.workspaces.flatMap(workspace => {
        const items = workspace.stems.filter(item => item.libraryStemId === stem.id)
        if (!items.length) return []
        const beyond = items.flatMap(item => item.clips ?? []).filter(clip => clip.sourceEnd > duration).length
        const unknown = items.some(item => !item.clips?.length)
        return [workspace.name + (beyond ? ' (' + beyond + ' passage(s) extend beyond the replacement)' : '') + (unknown ? ' (full-length passage duration unknown; inspect after recovery)' : '')]
      })
      if (!window.confirm('Replace ' + stem.name + ' from ' + song.name + ' with ' + file.name + '?\nOriginal SHA-256: ' + (stem.contentHash ?? 'unknown') + '\nOriginal song duration: ' + (song.duration ? song.duration.toFixed(2) + ' seconds (approximate stem duration)' : 'unknown') + '\nReplacement SHA-256: ' + hash + '\nReplacement duration: ' + duration.toFixed(2) + ' seconds\nAffected workspaces: ' + (affected.join(', ') || 'none') + '\nAll workspaces using this stem will use the replacement. Passages beyond its duration remain unavailable.')) return
      headers['X-Allow-Replacement'] = '1'
      headers['X-Expected-Original'] = stem.contentHash ?? 'none'
      headers['X-Replacement-Hash'] = hash
      headers['X-Workspace-Revision'] = String(store.revision ?? 0)
    } else if (!window.confirm('Restore ' + stem.name + ' from ' + song.name + ' using ' + file.name + '? The selected audio is identical. All workspaces using this stem will use it.')) return
    if (!stem.missing) headers['X-Allow-Replacement'] = '1'
    const response = await fetch('/api/library/relink/' + stem.id, { method: 'POST', headers, body: file })
    if (!response.ok) throw new Error(await response.text())
    setError('')
    setRefresh(value => value + 1)
  }
  return <section className="library" aria-label="Library">
    <div className="library-heading"><div><span className="library-eyebrow">YOUR COLLECTION</span><h2>Stem library</h2><p>Choose a song, then add the stems you want to mix.</p></div>
      <input aria-label="Search library" placeholder="Search songs or artists" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    <LibraryImport busy={busy} onSaved={() => setRefresh(value => value + 1)} />
    {error && <p role="alert">Library: {error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!error && !songs.length && <p>No songs in your library yet.</p>}
    {songs.filter(song => (song.name + ' ' + (song.artist ?? '')).toLowerCase().includes(query.toLowerCase())).map(song =>
      <details className="library-song" key={song.id}>
        <summary><span className="library-song-icon"><Music2 size={18} aria-hidden="true" /></span><span className="library-song-title"><strong>{song.name}</strong>{song.artist && <span>{song.artist}</span>}</span><span className="library-song-meta">{song.excluded ? 'Removed' : song.stems.filter(stem => !stem.excluded && !stem.missing).length + ' available stems'}{song.duration ? ' · ' + Math.floor(song.duration / 60) + ':' + String(Math.floor(song.duration % 60)).padStart(2, '0') : ''}</span><ChevronDown className="library-chevron" size={18} aria-hidden="true" /></summary>
        {song.excluded ? <button aria-label={'Restore ' + song.name + ' to library'} onClick={() => void exclude('songs', song.id, false).catch(e => setError(String(e)))}>Restore song</button> : <>
        <div className="library-song-body">
        <div className="library-manage"><button type="button" className="library-manage-toggle" aria-expanded={!!management[song.id]} onClick={() => setManagement(previous => ({ ...previous, [song.id]: !previous[song.id] }))}><SlidersHorizontal size={14} aria-hidden="true" /> Manage song</button>{management[song.id] && <div className="library-manage-actions">
        <button aria-label={'Remove ' + song.name + ' from library'} onClick={() => void exclude('songs', song.id, true).catch(e => setError(String(e)))}>Remove song</button>
        <button aria-label={'Delete ' + song.name + ' from disk'} onClick={() => void deleteAudio('songs', song.id, song.name, [...song.stems, ...(song.unidentified ?? [])].filter(stem => !stem.excluded)).catch(e => setError(String(e)))}>Delete song audio</button>
        </div>}</div>
        {song.analysisError ? <p role="alert">Could not read song for analysis: {song.analysisError} <button onClick={() => setRefresh(value => value + 1)}>Retry</button></p> : working === song.id || (song.fingerprint && (!song.analysis || song.analysis.fingerprint !== song.fingerprint)) ? <p role="status">Analyzing…</p> : song.analysis?.status === 'failed' ? <p role="alert">Analysis failed: {song.analysis.error} <button onClick={() => setSongs(items => items.map(item => item.id === song.id ? { ...item, analysis: { ...item.analysis!, fingerprint: '' } } : item))}>Retry analysis</button></p> : song.analysis?.result && <div className="library-analysis">
          <p>{effectiveBpm(song.analysis) === null ? 'BPM unknown' : effectiveBpm(song.analysis) + ' BPM'} · {effectiveKey(song.analysis)?.label ?? 'Key unknown'}</p>
          <small>Tempo confidence {Math.round(song.analysis.result.bpmConfidence * 100)}% · Key confidence {Math.round(song.analysis.result.keyConfidence * 100)}%{song.analysis.result.tempoFallback ? ' · tempo estimated without drums' : ''}</small>
          {!!song.unidentified?.length && <p>Unidentified stems were included as pitched audio; identify them for more reliable analysis.</p>}
          <label>BPM correction <BpmCorrection song={song} save={value => void saveCorrection(song, { manualBpm: value }).catch(err => setError(String(err)))} /></label>
          <label>Key correction <select aria-label={'Library key correction for ' + song.name} value={song.analysis.manualKey?.label ?? ''} onChange={e => void saveCorrection(song, { manualKey: keyByLabel(e.target.value) }).catch(err => setError(String(err)))}><option value="">Use detected</option>{KEY_OPTIONS.map(key => <option key={key.label}>{key.label}</option>)}</select></label>
        </div>}
        {editing === song.id ? <form onSubmit={event => {
          event.preventDefault()
          void fetch('/api/library/songs/' + song.id, { method: 'PATCH', headers: { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: title, artist }) })
            .then(response => { if (!response.ok) throw new Error('Could not update song details'); setSongs(items => items.map(item => item.id === song.id ? { ...item, name: title.trim(), artist: artist.trim() } : item)); setEditing(undefined) })
            .catch(e => setError(e instanceof Error ? e.message : String(e)))
        }}>
          <label>Title <input required maxLength={255} value={title} onChange={event => setTitle(event.target.value)} /></label>
          <label>Artist <input maxLength={255} value={artist} onChange={event => setArtist(event.target.value)} /></label>
          <button type="submit">Save details</button><button type="button" onClick={() => setEditing(undefined)}>Cancel</button>
        </form> : <button onClick={() => { setEditing(song.id); setTitle(song.name); setArtist(song.artist ?? '') }}>Edit details</button>}
        <div className="library-stems-heading"><span>STEMS</span><small>Select the parts you want to add</small></div>
        <div className="library-stems">{song.stems.map(stem => <div className="library-stem" key={stem.id}>
          {stem.excluded ? <button onClick={() => void exclude('stems', stem.id, false).catch(e => setError(String(e)))}>Restore {stem.name} to library</button> : <>
          <label><input type="checkbox" disabled={stem.missing} aria-label={'Select ' + stem.name} checked={!!selected[stem.id] && !stem.missing}
            onChange={e => setSelected(previous => ({ ...previous, [stem.id]: e.target.checked }))} /> {stem.changed ? 'Changed on disk: ' : stem.missing ? 'Missing: ' : ''}{stem.name}</label>
          {stem.changed && <p>{stem.contentHash ? 'Locate the original WAV or review a replacement. The existing file will be preserved.' : 'The original has no saved fingerprint; review any replacement carefully.'}</p>}
          {stem.missing && <label className="library-file-action">Locate WAV <input type="file" accept=".wav" aria-label={'Relink ' + stem.name} onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void relink(song, stem, file).catch(e => setError(e instanceof Error ? e.message : String(e)))
          }} /></label>}
          <div className="library-stem-manage"><button type="button" className="library-stem-toggle" aria-label={'Manage ' + stem.name} aria-expanded={!!management[stem.id]} onClick={() => setManagement(previous => ({ ...previous, [stem.id]: !previous[stem.id] }))}>•••</button>{management[stem.id] && <div>
          {!stem.missing && <label className="library-file-action">Replace WAV <input type="file" accept=".wav" aria-label={'Replace ' + stem.name} onChange={event => {
            const file = event.target.files?.[0]; event.target.value = ''
            if (file) void relink(song, stem, file).catch(e => setError(e instanceof Error ? e.message : String(e)))
          }} /></label>}
          <button onClick={() => void exclude('stems', stem.id, true).catch(e => setError(String(e)))}>Remove {stem.name} from library</button>
          {!stem.missing && <button aria-label={'Delete ' + stem.name + ' from disk'} onClick={() => void deleteAudio('stems', stem.id, stem.name, [stem]).catch(e => setError(String(e)))}>Delete audio</button>}
          </div>}</div>
          </>}
        </div>)}</div>
        {(song.unidentified ?? []).map(stem => <div key={stem.id}>
          {stem.excluded ? <button onClick={() => void exclude('stems', stem.id, false).catch(e => setError(String(e)))}>Restore {stem.name} to library</button> : <>
          <span>{stem.changed ? 'Changed on disk: ' : stem.missing ? 'Missing: ' : 'Needs identification: '}{stem.name} </span>
          {stem.changed && <p>{stem.contentHash ? 'Locate the original WAV or review a replacement. The existing file will be preserved.' : 'The original has no saved fingerprint; review any replacement carefully.'}</p>}
          {<label>{stem.missing ? 'Locate WAV' : 'Replace WAV'} <input type="file" accept=".wav" aria-label={(stem.missing ? 'Relink ' : 'Replace ') + stem.name} onChange={event => {
            const file = event.target.files?.[0]; event.target.value = ''
            if (file) void relink(song, stem, file).catch(e => setError(e instanceof Error ? e.message : String(e)))
          }} /></label>}
          <select aria-label={'Stem type for ' + stem.name} value={assignments[stem.id] ?? ''}
            onChange={event => setAssignments(current => ({ ...current, [stem.id]: event.target.value }))}>
            <option value="">Choose type</option>
            {['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other'].map(kind => <option key={kind}>{kind}</option>)}
          </select>
          <button disabled={!assignments[stem.id]} onClick={() => {
            void fetch('/api/library/identify/' + stem.id, { method: 'POST', headers: { 'X-Stem-Request': '1', 'Content-Type': 'application/json' },
              body: JSON.stringify({ kind: assignments[stem.id] }) }).then(response => {
              if (!response.ok) throw new Error('Could not identify ' + stem.name)
              setRefresh(value => value + 1)
            }).catch(e => setError(e instanceof Error ? e.message : String(e)))
          }}>Save type</button>
          <button onClick={() => void exclude('stems', stem.id, true).catch(e => setError(String(e)))}>Remove {stem.name} from library</button>
          {!stem.missing && <button aria-label={'Delete ' + stem.name + ' from disk'} onClick={() => void deleteAudio('stems', stem.id, stem.name, [stem]).catch(e => setError(String(e)))}>Delete audio</button>}
          </>}
        </div>)}
        <div className="library-actions">
          <button disabled={busy || !song.stems.some(stem => selected[stem.id] && !stem.missing && !stem.excluded)}
            aria-label={'Add selected stems from ' + song.name}
            onClick={() => void add(song, song.stems.filter(stem => selected[stem.id] && !stem.missing && !stem.excluded))}>Add selected</button>
          <button disabled={busy || !song.stems.some(stem => !stem.missing && !stem.excluded)} aria-label={'Add all stems from ' + song.name}
            onClick={() => void add(song, song.stems.filter(stem => !stem.missing && !stem.excluded))}>Add all</button>
        </div>
        </div>
        </>}
      </details>)}
  </section>
}
