import { useEffect, useState } from 'react'

export type LibrarySong = { id: string, name: string, stems: { id: string, name: string }[] }

export function Library({ add, busy }: {
  add: (song: LibrarySong, stems: LibrarySong['stems']) => Promise<void>, busy: boolean
}) {
  const [songs, setSongs] = useState<LibrarySong[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  useEffect(() => {
    fetch('/api/library', { headers: { 'X-Stem-Request': '1' } }).then(async response => {
      if (!response.ok) throw new Error(await response.text())
      return response.json() as Promise<{ songs: LibrarySong[] }>
    }).then(data => setSongs(data.songs)).catch(e => setError(e instanceof Error ? e.message : String(e)))
  }, [])
  return <section className="library" aria-label="Library">
    <div className="library-heading"><h2>Library</h2>
      <input aria-label="Search library" placeholder="Search songs" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    {error && <p role="alert">Library unavailable: {error}</p>}
    {!error && !songs.length && <p>No songs in your library yet.</p>}
    {songs.filter(song => song.name.toLowerCase().includes(query.toLowerCase())).map(song =>
      <details className="library-song" key={song.id}>
        <summary>{song.name} <small>{song.stems.length} stems</small></summary>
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
