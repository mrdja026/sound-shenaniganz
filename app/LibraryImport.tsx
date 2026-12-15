import { useRef, useState } from 'react'

const kinds = ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other']
type Candidate = { file: File, kind: string }
const headers = { 'X-Stem-Request': '1' }

export function LibraryImport({ onSaved, busy }: { onSaved: () => void, busy: boolean }) {
  const filesInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<Candidate[]>([])
  const [name, setName] = useState('')
  const [working, setWorking] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  function select(selected: File[]) {
    const wavs = selected.filter(file => /\.wav$/i.test(file.name))
    if (!wavs.length) { setError('No WAV stems found.'); return }
    setError(''); setStatus('')
    const path = wavs[0].webkitRelativePath.split('/')
    setName(path.length > 1 ? path[path.length - 2] : '')
    setFiles(wavs.map(file => ({ file, kind: kinds.find(kind => file.name.toLowerCase() === kind.toLowerCase() + '.wav') ?? '' })))
  }

  async function run() {
    if (!name.trim() || !files.length || files.some(file => !file.kind) || working) return
    setWorking(true); setError(''); setStatus('Preparing import')
    let id = ''
    try {
      const started = await fetch('/api/library/imports', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim() }) })
      if (!started.ok) throw new Error('Could not start import.')
      id = (await started.json()).id
      const failed: string[] = []
      let uploaded = 0
      for (const item of files) {
        setStatus('Importing ' + item.file.name)
        try {
          const response = await fetch('/api/library/imports/' + id + '/files', { method: 'POST',
            headers: { ...headers, 'X-Stem-Name': encodeURIComponent(item.file.name), 'X-Stem-Kind': item.kind }, body: item.file })
          if (!response.ok) throw new Error('Upload failed')
          uploaded++
        } catch { failed.push(item.file.name) }
      }
      if (!uploaded) throw new Error('Could not import any selected stems: ' + failed.join(', '))
      setStatus('Checking for duplicates')
      const check = await fetch('/api/library/imports/' + id + '/duplicates', { headers })
      if (!check.ok) throw new Error('Could not check for duplicates.')
      const { matches } = await check.json() as { matches: { identical: boolean }[] }
      if (matches.length && !window.confirm(matches.some(match => match.identical)
        ? 'These stems match the available stems of a library song byte for byte. Keep another copy?'
        : 'A song with the same name is already in the library. Keep another copy?')) {
        setStatus('Import cancelled.')
        return
      }
      const response = await fetch('/api/library/imports/' + id + '/finish', { method: 'POST', headers })
      if (!response.ok) throw new Error(await response.text() || 'Could not save the imported stems.')
      const result = await response.json() as { name: string, failed: string[] }
      id = ''
      const errors = [...failed, ...result.failed]
      setStatus('Imported ' + result.name + '.' + (errors.length ? ' Could not import: ' + errors.join(', ') + '.' : ''))
      setFiles([])
      onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed.'); setStatus('') }
    finally {
      if (id) void fetch('/api/library/imports/' + id, { method: 'DELETE', headers }).catch(() => {})
      setWorking(false)
    }
  }

  return <div className="library-import">
    <input hidden ref={filesInput} type="file" accept=".wav" multiple aria-label="Files to import into library"
      onChange={event => { select(Array.from(event.target.files ?? [])); event.target.value = '' }} />
    <input hidden ref={node => { folderInput.current = node; if (node) node.webkitdirectory = true }} type="file" aria-label="Folder to import into library"
      onChange={event => { select(Array.from(event.target.files ?? [])); event.target.value = '' }} />
    <button disabled={busy || working} onClick={() => filesInput.current?.click()}>Import stem files</button>
    <button disabled={busy || working} onClick={() => folderInput.current?.click()}>Import song folder</button>
    {files.length > 0 && <div className="library-import-form">
      <label>Song name <input value={name} maxLength={255} onChange={event => setName(event.target.value)} /></label>
      {files.map((item, index) => <label key={index}>{item.file.name} <select aria-label={'Import type for ' + item.file.name}
        value={item.kind} onChange={event => setFiles(current => current.map((value, i) => i === index ? { ...value, kind: event.target.value } : value))}>
        <option value="">Choose type</option>{kinds.map(kind => <option key={kind}>{kind}</option>)}
      </select></label>)}
      <button disabled={busy || working || !name.trim() || files.some(file => !file.kind)} onClick={() => void run()}>Import to library</button>
      <button disabled={working} onClick={() => setFiles([])}>Cancel import</button>
    </div>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </div>
}
