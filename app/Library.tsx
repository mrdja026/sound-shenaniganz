import { useEffect, useState } from 'react'

export type LibrarySong = { id: string, name: string, artist?: string, duration?: number, stems: { id: string, name: string }[] }

export function Library({ add, busy, revision }: {
  add: (song: LibrarySong, stems: LibrarySong['stems']) => Promise<void>, busy: boolean, revision: number
}) {
  const [songs, setSongs] = useState<LibrarySong[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<string>()
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  useEffect(() => {
    fetch('/api/library', { headers: { 'X-Stem-Request': '1' } }).then(async response => {
      if (!response.ok) throw new Error(await response.text())
      return response.json() as Promise<{ songs: LibrarySong[] }>
    }).then(data => setSongs(data.songs)).catch(e => setError(e instanceof Error ? e.message : String(e)))
  }, [revision])
  return <section className="library" aria-label="Library">
    <div className="library-heading"><h2>Library</h2>
      <input aria-label="Search library" placeholder="Search songs" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    {error && <p role="alert">Library unavailable: {error}</p>}
    {!error && !songs.length && <p>No songs in your library yet.</p>}
    {songs.filter(song => (song.name + ' ' + (song.artist ?? '')).toLowerCase().includes(query.toLowerCase())).map(song =>
      <details className="library-song" key={song.id}>
        <summary>{song.name}{song.artist ? ' — ' + song.artist : ''} <small>{song.stems.length} stems{song.duration ? ' · ' + Math.floor(song.duration / 60) + ':' + String(Math.floor(song.duration % 60)).padStart(2, '0') : ''}</small></summary>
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
        <div className="library-stems">{song.stems.map(stem => <label key={stem.id}>
          <input type="checkbox" aria-label={'Select ' + stem.name} checked={!!selected[stem.id]}
            onChange={e => setSelected(previous => ({ ...previous, [stem.id]: e.target.checked }))} /> {stem.name}
        </label>)}</div>
        <div className="library-actions">
          <button disabled={busy || !song.stems.some(stem => selected[stem.id])}
            aria-label={'Add selected stems from ' + song.name}
            onClick={() => void add(song, song.stems.filter(stem => selected[stem.id]))}>Add selected</button>
          <button disabled={busy} aria-label={'Add all stems from ' + song.name}
            onClick={() => void add(song, song.stems)}>Add all</button>
        </div>
      </details>)}
  </section>
}
