import { useRef, useState } from 'react'
import { FileAudio, FolderOpen, Scissors } from 'lucide-react'
import { separate } from './separate'

declare global {
  interface Window {
    showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>
  }
}

export function Separation({ busy, setBusy, add }: {
  busy: boolean
  setBusy: (busy: boolean) => void
  add: (files: File[], sourceName: string) => Promise<void>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<File>()
  const [status, setStatus] = useState('')
  const [folder, setFolder] = useState<FileSystemDirectoryHandle>()
  const [error, setError] = useState('')
  async function chooseFolder() {
    setError('')
    if (!window.showDirectoryPicker) {
      setError('Open the local app in Chrome or Edge to choose a writable folder.')
      return
    }
    try {
      setFolder(await window.showDirectoryPicker({ mode: 'readwrite' }))
      setStatus('')
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        setError('Cannot access that folder. Choose a writable folder and allow changes.')
      }
    }
  }

  async function run() {
    if (!source || !folder || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await separate(source, folder, setStatus)
      const missing = ['vocals', 'guitar', 'bass', 'drums', 'other', 'piano']
        .filter(stem => !result.files.some(file => file.name === stem + '.wav') && !result.failed.includes(stem + '.wav'))
      setStatus('Loading saved stems')
      await add(result.files, source.name.replace(/\.[^.]+$/, ''))
      setStatus('Saved to ' + result.path + '. ' +
        (result.failed.length ? 'Could not save: ' + result.failed.join(', ') + '. ' : '') +
        (missing.length ? 'Missing stems: ' + missing.join(', ') + '. ' : '') +
        'Stems may contain bleed or artifacts.')
    } catch (e) {
      setStatus('')
      setError(e instanceof Error ? e.message : 'Could not separate this song.')
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label="Stem separation">
    <div className="separation">
      <input type="file" aria-label="Source song" hidden ref={input} accept=".wav,.mp3,.flac"
        onChange={e => {
          if (e.target.files?.length) {
            setSource(e.target.files[0])
            setStatus('')
            setError('')
          }
          e.target.value = ''
        }} />
      <div>
        <small>Source song</small>
        <button disabled={busy} onClick={() => input.current?.click()}><FileAudio size={18} />
          {source ? 'Change song' : 'Choose song'}</button>
        <span title={source?.name}>{source?.name ?? 'MP3, WAV or FLAC'}</span>
      </div>
      <div>
        <small>Output folder</small>
        <button disabled={busy} onClick={chooseFolder}><FolderOpen size={18} />
          {folder ? 'Change folder' : 'Choose output folder'}</button>
        <span title={folder?.name}>{folder?.name ?? 'Not selected'}</span>
      </div>
      <button className="import" disabled={!source || !folder || busy} onClick={run}><Scissors size={17} />Separate song</button>
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
