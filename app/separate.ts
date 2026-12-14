const endpoint = '/api/separate/'
const headers = { 'X-Stem-Request': '1' }

async function generate(source: File, progress: (message: string) => void) {
  const extension = source.name.split('.').pop()?.toLowerCase()
  if (!extension || !['mp3', 'wav', 'flac'].includes(extension)) throw new Error('Choose an MP3, WAV or FLAC song.')
  const response = await fetch(endpoint + extension, { method: 'POST', headers, body: source })
  if (!response.ok || !response.body) throw new Error(response.status === 409
    ? 'Another song is being separated.' : 'Start the local app with npm run dev.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) throw new Error('Separation ended before returning any stems.')
    const lines = (pending + value).split('\n')
    pending = lines.pop()!
    for (const line of lines) {
      const event = JSON.parse(line)
      if (event.error) throw new Error(event.error)
      if (event.status) progress(event.status)
      if (event.token) return event as { token: string, files: string[] }
    }
  }
}

async function newFolder(parent: FileSystemDirectoryHandle, source: File) {
  const base = source.name.replace(/\.[^.]+$/, '').replace(/[. ]+$/, '') || 'Song'
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : base + ' (' + i + ')'
    try {
      await parent.getDirectoryHandle(name)
    } catch (e) {
      if (e instanceof DOMException && e.name === 'TypeMismatchError') continue
      if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e
      return parent.getDirectoryHandle(name, { create: true })
    }
  }
}

export async function separate(source: File, parent: FileSystemDirectoryHandle, progress: (message: string) => void) {
  progress('Preparing ' + source.name)
  const { token, files } = await generate(source, progress)
  const url = endpoint + token
  try {
    const folder = await newFolder(parent, source)
    const saved: File[] = []
    const failed: string[] = []
    for (const name of files) {
      progress('Saving ' + name)
      try {
        const response = await fetch(url + '/' + name, { headers })
        if (!response.ok || !response.body) throw new Error('Cannot read ' + name)
        const handle = await folder.getFileHandle(name, { create: true })
        await response.body.pipeTo(await handle.createWritable())
        saved.push(await handle.getFile())
      } catch {
        failed.push(name)
      }
    }
    if (!saved.length) throw new Error('Could not save stems. Check folder access and free space.')
    return { files: saved, failed, path: parent.name + '/' + folder.name }
  } finally {
    void fetch(url, { method: 'DELETE', headers }).catch(() => {})
  }
}
