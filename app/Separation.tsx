import { useRef, useState } from 'react'
import { FileAudio, Scissors } from 'lucide-react'
import { checkDuplicates, saveJob, SaveError, separate, type PendingSave } from './separate'

export function Separation({ busy, setBusy, onSaved }: {
  busy: boolean, setBusy: (busy: boolean) => void, onSaved: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<File>()
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [pendingSave, setPendingSave] = useState<PendingSave>()
  async function run() {
    if (!source || busy) return
    setBusy(true)
    setError('')
    try {
      let result
      if (pendingSave) {
        setStatus('Retrying save to library')
        result = await saveJob(pendingSave)
        setPendingSave(undefined)
      } else {
        setStatus('Checking for duplicates')
        const { hash, matches } = await checkDuplicates(source)
        if (matches.length && !window.confirm(matches.some(match => match.identical)
          ? 'Identical audio is already in the library. Keep another copy?'
          : 'A song with a matching name is already in the library. Keep another copy?')) {
          setStatus('Separation cancelled.')
          return
        }
        result = await separate(source, hash, setStatus)
      }
      const missing = ['vocals', 'guitar', 'bass', 'drums', 'other', 'piano']
        .filter(stem => !result.saved.includes(stem + '.wav') && !result.failed.includes(stem + '.wav'))
      onSaved()
      setStatus('Saved to library: ' + result.name + '. ' +
        (result.warning ? result.warning + '. ' : '') +
        (result.metadataWarning ? result.metadataWarning + ' ' : '') +
        (result.failed.length ? 'Could not save: ' + result.failed.join(', ') + '. ' : '') +
        (missing.length ? 'Missing stems: ' + missing.join(', ') + '. ' : '') +
        'Stems may contain bleed or artifacts.')
    } catch (e) {
      if (e instanceof SaveError) setPendingSave(e.job)
      setStatus('')
      setError(e instanceof Error ? e.message : 'Could not separate this song.')
    } finally { setBusy(false) }
  }
  return <section aria-label="Stem separation">
    <div className="separation">
      <input type="file" aria-label="Source song" hidden ref={input} accept=".wav,.mp3,.flac"
        onChange={e => { if (e.target.files?.length) { setSource(e.target.files[0]); setPendingSave(undefined); setStatus(''); setError('') } e.target.value = '' }} />
      <div><small>Source song</small>
        <button disabled={busy} onClick={() => input.current?.click()}><FileAudio size={18} />{source ? 'Change song' : 'Choose song'}</button>
        <span title={source?.name}>{source?.name ?? 'MP3, WAV or FLAC'}</span>
      </div>
      <button className="import" disabled={!source || busy} onClick={run}><Scissors size={17} />{pendingSave ? 'Retry saving' : 'Separate song'}</button>
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
