import { keyName, mixBpm, projectEnd, type LibrarySong, type Project } from './model'
import { renderProject, SAMPLE_RATE, type Takes } from './engine'
import { exportMix } from './api'

// Saves a mix as a file: choose the place, prepare every stem, mix them, even out the loudness, write.

export type Format = 'mp3' | 'wav'
const KINDS = { mp3: { description: 'MP3 audio', accept: { 'audio/mpeg': ['.mp3'] } }, wav: { description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } } }
type Picker = (options: object) => Promise<FileSystemFileHandle>
// Characters that some systems do not allow in a file name.
const fileName = (text: string) => text.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 180) || 'Mix'

// Returns the name of the saved file, or null when the window for choosing a place was closed.
export async function saveMix(mix: Project, name: string, format: Format, songs: (id: string) => LibrarySong | undefined, prepare: (project: Project) => Promise<Takes>, status: (text: string) => void) {
  const project = structuredClone(mix), suggestedName = fileName(name) + '.' + format, picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker
  if (!projectEnd(project)) throw new Error('The mix is empty.')
  let file: FileSystemFileHandle | null = null
  if (picker) try { file = await picker.call(window, { id: 'mixes', startIn: 'music', suggestedName, types: [KINDS[format]] }) } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    throw error
  }
  try {
    status('Preparing the sound…')
    const takes = await prepare(project)
    status('Mixing…')
    const sound = await renderProject(project, songs, takes), left = sound.getChannelData(0), right = sound.getChannelData(1), both = new Float32Array(sound.length * 2)
    for (let i = 0; i < left.length; i++) { both[2 * i] = left[i]; both[2 * i + 1] = right[i] }
    if (sound.sampleRate !== SAMPLE_RATE) throw new Error('The mix could not be saved.')
    status('Evening out the loudness…')
    const bytes = await exportMix(both, { format, title: name, bpm: mixBpm(project), key: project.key ? keyName(project.key).replace(' maj', '').replace(' min', 'm') : '' })
    if (file) {
      try {
        const out = await file.createWritable()
        await out.write(bytes)
        await out.close()
      } catch (error) {
        console.error(error)
        throw new Error('The file could not be written there. Try another folder.')
      }
      return file.name
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([bytes]))
    link.download = suggestedName
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    return suggestedName
  } catch (error) {
    // Choosing a place already made an empty file. A file that was there before is left as it was.
    if (file && (await file.getFile().catch(() => null))?.size === 0) await (file as FileSystemFileHandle & { remove?: () => Promise<void> }).remove?.().catch(() => {})
    throw error
  }
}
