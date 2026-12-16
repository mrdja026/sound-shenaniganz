const endpoint = '/api/separate/'
const headers = { 'X-Stem-Request': '1' }
export const SONG_EXTENSIONS = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'aif', 'aiff', 'ogg']

export async function checkDuplicates(source: File) {
  const digest = await crypto.subtle.digest('SHA-256', await source.arrayBuffer())
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const response = await fetch('/api/library/duplicates', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: source.name.replace(/\.[^.]+$/, ''), hash }) })
  if (!response.ok) throw new Error('Could not check the library for duplicates.')
  const result = await response.json() as { matches: { identical: boolean }[] }
  return { hash, matches: result.matches }
}

export type PendingSave = { token: string, filename: string, hash: string, warning: string }
export class SaveError extends Error {
  constructor(message: string, readonly job: PendingSave) { super(message) }
}

export async function saveJob(job: PendingSave) {
  try {
    const saved = await fetch('/api/library/save/' + encodeURIComponent(job.token), {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: job.filename, hash: job.hash }),
    })
    if (!saved.ok) throw new Error(await saved.text() || 'Could not save stems to the library.')
    const result = await saved.json() as { name: string, saved: string[], failed: string[], metadataWarning?: string }
    void fetch(endpoint + job.token, { method: 'DELETE', headers }).catch(() => {})
    return { ...result, warning: job.warning }
  } catch (error) {
    throw new SaveError((error instanceof Error ? error.message : 'Could not save stems') + ' Retry saving before choosing another song.', job)
  }
}

export async function separate(source: File, hash: string, progress: (message: string) => void) {
  const extension = source.name.split('.').pop()?.toLowerCase()
  if (!extension || !SONG_EXTENSIONS.includes(extension)) throw new Error('Choose an MP3, WAV or FLAC song.')
  const response = await fetch(endpoint + extension, { method: 'POST', headers, body: source })
  if (!response.ok || !response.body) throw new Error(response.status === 409 ? 'Another song is being separated.' : 'Start the local app with npm run dev.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  let token = ''
  let warning = ''
  while (!token) {
    const { value, done } = await reader.read()
    if (done) throw new Error('Separation ended before returning any stems.')
    const lines = (pending + value).split('\n')
    pending = lines.pop()!
    for (const line of lines) {
      const event = JSON.parse(line)
      if (event.error) throw new Error(event.error)
      if (event.status) progress(event.status)
      if (event.token) { token = event.token; warning = event.warning ?? '' }
    }
  }
  progress('Saving stems to library')
  return saveJob({ token, filename: source.name, hash, warning })
}
