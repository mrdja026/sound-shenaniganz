import './studio.css'
import { KEY_VERSION } from '../analysis'
import { checkDuplicates, saveJob, SaveError, separate, SONG_EXTENSIONS, type PendingSave } from '../separate'
import { analyzeSong, correctBpm, correctKey, findParts, giveParts, loadLibrary, loadPeaks, loadProjects, loadTake, renamePart, renameSong, updateKey, saveProjects, trashSong, type Peaks, type Store } from './api'
import { Engine } from './engine'
import { saveMix, type Format } from './export'
import { mashScreen } from './mash-screen'
import { canPlay, canSing } from './mashup'
import { addSong, ALL, audible, BAR, clear, copyTargets, duplicateSection, findSection, fitSemitones, followKey, freeStart, INSTRUMENTAL, keyLabel, keyName, KEYS, keysFit, magnet, measuredKeys, measureGrid, MIN_BEATS, mixBpm, newId, newProject,
  PART_KINDS, PART_LABEL, pasteClips, projectEnd, refreshTracks, removeTargets, sectionBeats, sectionEnd, semitones, setMixTempo, setSync, shiftKey, shiftMany, songGrid, songKey, songParts, songSection, speed, splitAt, stemPieces, STEM_LABEL, stemOf, STEMS, tempoRatio,
  toBeats, unsureKey, toSeconds, VOCALS, type Channel, type Clipboard, type LibrarySong, type Part, type Project, type Section, type StemKey, type Stems, type Target, type Track } from './model'

const COLORS = ['#3d9cff', '#ff9a2e', '#b18cff', '#3ecfb2', '#ff6fa3', '#d9c04a']
const PEAK_RATE = 100
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T
const within = <T extends HTMLElement = HTMLElement>(parent: Element, selector: string) => parent.querySelector(selector) as T
const make = (html: string) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement }
const esc = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const PLAY = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M3 1.5v13l11-6.5z"/></svg>'
const PAUSE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M3 2h3.6v12H3zM9.4 2H13v12H9.4z"/></svg>'

const SPARK = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M8 2l1.7 4.8 4.8 1.700-4.800 1.700L8 15l-1.700-4.800L1.500 8.500l4.800-1.700zM15.500 12l.9 2.600 2.600.9-2.600.9-.9 2.600-.9-2.600-2.600-.9 2.600-.9z"/></svg>'
const LANES = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><rect x="1" y="3" width="11" height="4" rx="1.200"/><rect x="6" y="8.500" width="13" height="4" rx="1.200"/><rect x="3" y="14" width="9" height="4" rx="1.200"/></svg>'

// Keys and places have other names on Windows.
const MAC = /Mac/.test(navigator.platform)
document.documentElement.classList.toggle('pc', !MAC)
const local = (text: string) => MAC ? text : text.replace(/⌘/g, 'Ctrl+').replace(/\bCmd\b/g, 'Ctrl').replace(/\bOption\b/g, 'Alt').replace(/⌫/g, 'Del').replace(/\bTrash\b/g, 'Recycle Bin')

$('#app').innerHTML = local(`
 <header id="bar">
 <nav id="modes"><span class="app">Sound Shenaniganz</span><span id="screen" role="group" aria-label="Part of the program"><button data-v="mash" disabled>${SPARK}Quick mashup</button><button data-v="edit" disabled>${LANES}Editor</button></span><span class="saved" id="saved" role="status"></span></nav>
 <div id="top">
  <button id="proj" title="Your mixes: open, duplicate, rename, delete"><b></b><i>▾</i></button><button id="new" title="Start a new mix. The present one stays saved.">New mix</button>
  <button class="ico" id="undo" title="Undo (Cmd+Z)" aria-label="Undo"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 3 3 6l3 3M3.4 6H10a3.5 3.5 0 0 1 0 7H7"/></svg></button>
  <button class="ico" id="redo" title="Redo (Shift+Cmd+Z)" aria-label="Redo"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m10 3 3 3-3 3M12.6 6H6a3.5 3.5 0 0 0 0 7h3"/></svg></button>
  <span class="sp"></span>
  <button class="ico" id="home" title="Back to start" aria-label="Back to start"><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><path d="M1 1h2v12H1zM13 1v12L4 7z"/></svg></button>
  <button id="play" title="Play / pause (Space)" aria-label="Play">${PLAY}</button>
  <div id="pos" class="num" title="Bar and beat, time / length"><b></b><span></span></div>
  <div class="box" title="Tempo of the whole mix. Every song with SYNC on follows it. Shift-click − or + for small steps."><label>TEMPO</label><button id="slower" aria-label="Slower">−</button><button class="val num" id="bpm" aria-label="Tempo of the mix"></button><button id="faster" aria-label="Faster">+</button></div>
  <div class="box" title="Key of the whole mix. Songs with Match key on shift to fit it."><label>KEY</label><button class="val" id="key" aria-label="Key of the mix"></button></div>
  <span class="sp"></span>
  <button id="export" title="Save the whole mix as an MP3 or WAV file">Export</button>
  <div id="meter" title="Output level"><i><u></u></i><i><u></u></i><span>Output</span></div>
 </div>
 </header>
 <aside id="side" class="card">
  <button id="drop"><span>+ Add songs</span><small>Click, or drop MP3, WAV, FLAC, M4A</small></button><input type="file" id="file" aria-label="Choose songs" multiple hidden>
  <input id="q" placeholder="Search songs or artists" aria-label="Search">
  <div id="list"></div>
 </aside>
 <main id="tl" class="card">
  <div id="tools">
   <button id="cut" title="Split the song at the red line (S)">Split</button><button id="copy" title="Copy what is selected (Cmd+C). Shift + drag across a track selects a range.">Copy</button><button id="paste" title="Paste at the red line (Cmd+V)">Paste</button><button id="dup" title="Repeat what is selected right after it (D)">Duplicate</button><button id="del" title="Delete what is selected, or the whole track when you click its name (Delete)">Delete</button>
   <span class="lab">Snap to</span><span class="seg" id="snap" title="A song sticks to bars or beats when it comes close. Hold Cmd while dragging to move it freely."><button data-v="4">Bar</button><button data-v="1">Beat</button><button data-v="0">Off</button></span>
   <span class="sp"></span><button id="fit" title="Show the whole mix">Fit mix</button><span class="lab">Zoom</span><input id="zoom" type="range" min="0" max="100" step="0.1" aria-label="Zoom">
  </div>
  <div id="rule"><canvas></canvas></div>
  <div id="rows"></div>
 </main>
 <section id="mix" class="card" aria-label="Selection"></section>
 <section id="mash" class="card" aria-label="Make a mashup"></section>`)
document.body.append(make('<div id="pop"></div>'), make('<div id="toast" role="status"></div>'), make('<div id="over">Drop to add songs</div>'),
  make(`<div id="start" role="dialog" aria-label="What do you want to do?"><button class="first" data-v="mash" disabled>${SPARK}<b>Make a quick mashup</b><span>Pick two songs, the program does the rest</span></button><button data-v="edit" disabled>${LANES}<b>Open editor</b><span></span></button></div>`))

/* ---------- state ---------- */
type Job = { id: string, file?: File, name: string, status: string, progress: number, error?: string, pending?: PendingSave }
type Pick = { row: string, id: string }
type Range = { rows: string[], from: number, to: number }
type Wave = { data: Partial<Record<StemKey, Peaks>>, top: number, empty: Set<StemKey>, ready: boolean }
let library: LibrarySong[] = []
let store: Store = { version: 1, active: '', projects: [] }
let project: Project = newProject('My first mix')
let undo: string[] = [], redo: string[] = []
const jobs: Job[] = []
const analyzing = new Map<string, string>()
const waves = new Map<string, Wave>()
const view = { zoom: 2, x: 0, width: 0, snap: 1, beat: 0, section: null as string | null, row: '', more: [] as Pick[], range: null as Range | null, hold: false, query: '', showEmpty: false, fit: true }
const song = (id: string) => library.find(item => item.id === id)
// The quick mashup plays its own mix, so the one in the editor stays as it was.
let simple = false
const heard = () => simple ? mash.project() ?? newProject('Empty') : project
const engine = new Engine(song, loadTake)
engine.onLoad = () => drawStatus()
engine.onError = text => toast(text)

const colorOf = (track: Track) => COLORS[track.color % COLORS.length]
const trackOf = (row = view.row) => project.tracks.find(track => track.id === row.split('/')[0])
const stemOfRow = (row: string) => (row.split('/')[1] ?? null) as StemKey | null
// One section is the main selection. Shift adds more sections, or selects a range across the tracks instead.
function select(row: string, id: string | null = null) { Object.assign(view, { row, section: id, more: [], range: null }) }
const picks = (): Pick[] => (view.section ? [{ row: view.row, id: view.section }, ...view.more] : []).filter(item => findSection(project, item.id))
function targets(): Target[] {
  if (view.range) {
    const { rows, from, to } = view.range
    return rows.flatMap(row => { const track = trackOf(row); return track ? [{ track, stem: stemOfRow(row), from, to }] : [] })
  }
  return picks().map(({ row, id }) => {
    const { track, section } = findSection(project, id)!
    return { track, section, stem: section.part ?? stemOfRow(row), from: section.start, to: sectionEnd(project, track, section) }
  })
}
const length = (id: string) => song(id)?.duration ?? 0
const isSame = (a: Stems, b: Stems, id: string) => STEMS.every(stem => !hasSound(id, stem) || a[stem] === b[stem])
// A tempo that was typed in and is far from the measured one is the usual reason why songs drift apart.
const doubtful = (item: LibrarySong | undefined) => {
  const typed = item?.analysis?.manualBpm, found = measureGrid(item)?.bpm
  if (!typed || !found) return null
  return [0.5, 1, 2].every(times => Math.abs(typed / found / times - 1) > 0.015) ? { typed, found } : null
}
const hasSound = (id: string, stem: StemKey) => !!stemOf(song(id), stem) && !waves.get(id)?.empty.has(stem)
const time = (beats: number) => { const s = Math.max(0, toSeconds(project, beats)); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') }
const bar = (beat: number) => Math.floor(beat / BAR + 1e-6) + 1
const db = (volume: number) => volume <= 0.001 ? '−∞' : (volume > 1.0001 ? '+' : '') + (20 * Math.log10(volume)).toFixed(1).replace(/^-?0\.0$/, '0').replace('-', '−')
const signed = (value: number) => value ? (value > 0 ? '+' : '−') + Math.abs(value) : '0'
const initials = (name: string) => name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).map(word => word[0]).join('').slice(0, 2).toUpperCase() || '♪'
let toastTimer = 0
function toast(text: string) { const e = $('#toast'); e.textContent = text; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => e.classList.remove('on'), 4200) }

/* ---------- saving ---------- */
let saveTimer = 0, saving: Promise<boolean> | null = null, dirty = false
function drawSaved(text: string, bad = false) { const e = $('#saved'); e.textContent = text; e.classList.toggle('bad', bad) }
function queueSave() { dirty = true; drawSaved('Saving…'); clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void flush(), 500) }
async function flush(): Promise<boolean> {
  clearTimeout(saveTimer)
  while (saving) await saving
  if (!dirty) return true
  dirty = false
  saving = (async () => {
    try {
      store.active = project.id
      store.screen = simple ? 'mash' : 'edit'
      store.revision = (await saveProjects(store)).revision
      if (!dirty) drawSaved('Saved')
      return true
    } catch (error) {
      dirty = true
      drawSaved('Not saved', true)
      $('#saved').title = message(error)
      saveTimer = window.setTimeout(() => void flush(), 5000)
      return false
    }
  })()
  const result = await saving
  saving = null
  return result
}
// The desktop window asks this before it closes.
;(window as unknown as { saveWorkspaceBeforeClose: () => Promise<boolean | 'busy'> }).saveWorkspaceBeforeClose = async () => {
  const saved = await flush()
  return saved && (exporting || jobs.some(job => !job.error)) ? 'busy' : saved
}

/* ---------- changes and undo ---------- */
const state = () => JSON.stringify({ bpm: project.bpm, key: project.key, tracks: project.tracks })
function commit(before: string) {
  if (before === state()) return false
  undo.push(before)
  if (undo.length > 300) undo.shift()
  redo = []
  queueSave()
  engine.update(heard())
  return true
}
// Song tempos live in the library. This brings the open mix in line with them.
function followLibrary() {
  const before = state()
  refreshTracks(project, song)
  if (before !== state()) queueSave()
  engine.update(heard())
}
function change(work: () => void) { const before = state(); work(); commit(before); draw() }
function travel(from: string[], to: string[]) {
  if (!from.length) return
  to.push(state())
  Object.assign(project, JSON.parse(from.pop()!))
  queueSave()
  followLibrary()
  draw()
}
function showScreen(next: boolean) {
  if (simple !== next) { engine.pause(); engine.seek(next ? 0 : toSeconds(project, view.beat)) }
  simple = next
  $('#app').classList.toggle('simple', simple)
  document.querySelectorAll<HTMLElement>('#screen button').forEach(button => { const on = (button.dataset.v === 'mash') === simple; button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on)) })
  if (simple) mash.open()
  engine.update(heard())
  draw()
}
function openProject(next: Project) {
  engine.pause()
  engine.seek(0)
  // A new mix that was never used does not stay on the list.
  if (next !== project && unused(project)) store.projects = store.projects.filter(item => item !== project)
  project = next
  undo = []; redo = []
  select(project.tracks[0]?.id ?? '')
  Object.assign(view, { beat: 0, x: 0, fit: true })
  queueSave()
  followLibrary()
  loadWaves()
  draw()
}

/* ---------- library and analysis ---------- */
async function refresh() {
  library = await loadLibrary()
  followLibrary()
  loadWaves()
  draw()
  for (const item of library) {
    const analysis = item.analysis
    if (item.fingerprint && analysis?.fingerprint !== item.fingerprint && !analyzing.has(item.id)) void analyze(item)
  }
  for (const item of library) renewKey(item)
  for (const item of library) lookForParts(item)
}
// Songs added before the key was measured in the present way are measured again, once.
const renewed = new Set<string>()
function renewKey(item: LibrarySong) {
  const analysis = item.analysis
  if (renewed.has(item.id) || analyzing.has(item.id) || analysis?.status !== 'ready' || analysis.fingerprint !== item.fingerprint || !analysis.result || analysis.result.keyVersion === KEY_VERSION) return
  renewed.add(item.id)
  analysisQueue = analysisQueue.then(async () => {
    const now = song(item.id), before = songKey(now)
    if (!now?.analysis?.result) return
    await updateKey(now)
    library = await loadLibrary()
    const after = songKey(song(item.id))
    if (after !== before) {
      // A mix that took its key from this song keeps following it. Songs with AUTO on move to the corrected key.
      for (const entry of store.projects) followKey(entry, song, item.id, before)
      queueSave()
      engine.update(heard())
      if (after) toast(`${item.name} is in ${keyName(after)}${before ? ', not ' + keyName(before) : ''}. Keys are now measured better.`)
    }
    draw()
  }).catch(error => toast(item.name + ': ' + message(error)))
}
// Intro, verse, chorus… Found once per song, one song at a time, after its tempo and key.
let analysisQueue: Promise<unknown> = Promise.resolve()
const asked = new Set<string>(), listening = new Set<string>()
function lookForParts(item: LibrarySong) {
  if (item.parts || !item.fingerprint || asked.has(item.id)) return
  asked.add(item.id)
  listening.add(item.id)
  drawList()
  analysisQueue = analysisQueue.then(async () => {
    if (!song(item.id)) return
    try {
      const found = await findParts(item.id), now = song(item.id)
      if (now) giveParts(now, found)
      followLibrary()   // the beats can place the tempo of the song more exactly
    } catch (error) { toast(item.name + ': ' + message(error)) }
  }).catch(() => {}).then(() => { listening.delete(item.id); draw() })
}
function analyze(item: LibrarySong) {
  analyzing.set(item.id, 'Finding tempo and key')
  drawList()
  const work = analysisQueue.then(async () => {
    try { await analyzeSong(item) } catch (error) { toast(item.name + ': ' + message(error)) }
    library = await loadLibrary()
    analyzing.delete(item.id)
    followLibrary()
    draw()
  })
  analysisQueue = work.catch(() => {})
  return work
}
function loadWaves() {
  for (const id of new Set(project.tracks.map(track => track.songId))) {
    if (waves.has(id) || !song(id)) continue
    const wave: Wave = { data: {}, top: 1, empty: new Set(), ready: false }
    waves.set(id, wave)
    void Promise.all(STEMS.map(async stem => {
      const file = stemOf(song(id), stem)
      if (!file) return
      const peaks = await loadPeaks(file.id)
      wave.data[stem] = peaks
      let active = 0
      for (const value of peaks.level) if (AMP[value] > 0.01) active++
      if (active / Math.max(1, peaks.level.length) < 0.005) wave.empty.add(stem)
    })).then(() => {
      wave.top = Math.max(0.05, ...STEMS.flatMap(stem => wave.data[stem] ? [AMP[wave.data[stem].peak.reduce((a, b) => Math.max(a, b), 0)]] : []))
      wave.ready = true
      draw()
    }, error => { waves.delete(id); toast(message(error)) })
  }
}

/* ---------- new songs ---------- */
let separating = false
function addFiles(files: Iterable<File>) {
  for (const file of files) {
    const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!SONG_EXTENSIONS.includes(extension)) { toast(file.name + ' is not a supported song file'); continue }
    jobs.push({ id: newId(), file, name: file.name.replace(/\.[^.]+$/, ''), status: 'Waiting', progress: 0 })
  }
  drawList()
  void work()
}
async function work() {
  if (separating) return
  separating = true
  for (let job = next(); job; job = next()) {
    const current = job
    try {
      const before = new Set(library.map(item => item.id))
      const update = (status: string, progress = current.progress) => { current.status = status; current.progress = progress; drawList() }
      update('Reading the song', 2)
      if (current.pending) await saveJob(current.pending)
      else {
        const { hash, matches } = await checkDuplicates(current.file!)
        if (matches.some(match => match.identical)) { toast(current.name + ' is already in your library'); jobs.splice(jobs.indexOf(current), 1); continue }
        await separate(current.file!, hash, text => {
          const percent = /(\d+)%/.exec(text)
          if (percent) update('Separating stems ' + percent[1] + '%', 5 + Number(percent[1]) * 0.85)
          else if (text.startsWith('Saving')) update('Saving stems', 93)
          else if (text.includes('retrying on CPU')) update('Separating stems (slower, on the processor)')
          else update('Separating stems')
        })
      }
      library = await loadLibrary()
      jobs.splice(jobs.indexOf(current), 1)
      const added = library.find(item => !before.has(item.id))
      if (added) await analyze(added)
      toast((added?.name ?? current.name) + (simple ? ' is ready. Choose its vocals or its music.' : ' is ready. Drag it into the mix.'))
    } catch (error) {
      if (error instanceof SaveError) current.pending = error.job
      current.error = message(error)
      drawList()
    }
  }
  separating = false
  drawList()
}
const next = () => jobs.find(job => !job.error)

/* ---------- drawing: songs ---------- */
function drawList() {
  const list = $('#list'), top = list.scrollTop, query = view.query.toLowerCase()
  list.textContent = ''
  for (const job of jobs) {
    const card = make(`<div class="song ${job.error ? 'err' : ''}" style="--k:#6f6f78"><div class="r"><div class="cov">${esc(initials(job.name))}</div><div class="nm"><b title="${esc(job.name)}">${esc(job.name)}</b><span>${job.error ? 'Not added' : esc(job.status)}</span></div></div>
      ${job.error ? `<div class="why">${esc(job.error)}</div><div class="acts"><button class="plus">Try again</button><button class="x">Dismiss</button></div>` : `<div class="bar"><i style="width:${job.progress}%"></i></div>`}</div>`)
    if (job.error) {
      within(card, '.plus').onclick = () => { job.error = undefined; job.status = 'Waiting'; drawList(); void work() }
      within(card, '.x').onclick = () => { jobs.splice(jobs.indexOf(job), 1); drawList() }
    }
    list.append(card)
  }
  for (const item of library) {
    const change = fitOf(item)
    if (query && !(item.name + ' ' + (item.artist ?? '')).toLowerCase().includes(query)) continue
    const grid = songGrid(item), key = songKey(item), used = simple ? undefined : project.tracks.find(track => track.songId === item.id), busy = analyzing.get(item.id)
    const doubt = !busy && doubtful(item), unsure = unsureKey(item), keyTitle = unsure ? `Maybe ${measuredKeys(item).slice(0, 3).map(keyName).join(', or ')}. The program is not sure, so check it by ear. ` : ''
    const card = make(`<div class="song" draggable="true" style="--k:${used ? colorOf(used) : '#85858f'}"><div class="r"><div class="cov">${esc(initials(item.name))}</div><div class="nm"><b title="${esc(item.name)}">${esc(item.name)}</b><span>${esc(item.artist || 'Unknown artist')}</span></div><button class="chev" aria-label="More options for ${esc(item.name)}" title="Fix BPM or key, rename, delete">•••</button></div>
      <div class="m num">${busy ? busy : grid ? `<b style="color:var(--${doubt ? 'yellow' : 'text'})">${grid.bpm.toFixed(1)}</b> BPM${doubt ? `<button class="check" title="You typed ${doubt.typed}, but the recording sounds like ${doubt.found.toFixed(1)}. Click to fix the tempo.">check</button>` : ''}` : '<span class="warn">Tempo unknown</span><button class="check" title="Click to enter the tempo">set</button>'}${key && !busy ? ` <button class="pill ${unsure ? 'unsure' : !simple && project.tracks.length && project.key && keysFit(key, project.key) ? 'ok' : ''}" title="${keyTitle}Click to fix the key.">${keyName(key)}${unsure ? '<i>check</i>' : ''}</button>` : ''}<span class="fit ${change?.kind ?? ''}" ${change ? `title="${change.title}"` : ''}>${change ? change.text : item.duration ? Math.floor(item.duration / 60) + ':' + String(Math.floor(item.duration % 60)).padStart(2, '0') : ''}</span></div>
      ${listening.has(item.id) && !busy ? '<div class="mini wait">Finding the parts of the song…</div>' : item.parts ? `<div class="mini" title="${esc(songParts(item).map(part => PART_LABEL[part.kind]).join(', '))}">${songParts(item).map(part => `<i class="k-${part.kind}" style="flex:${(part.end - part.start).toFixed(1)}"></i>`).join('')}</div>` : ''}<div class="acts">${simple ? `<button class="sing ${mash.roleOf(item.id).includes('vocals') ? 'on' : ''}" ${canSing(item) ? '' : 'disabled'}>Use vocals</button><button class="band ${mash.roleOf(item.id).includes('music') ? 'on' : ''}" ${canPlay(item) ? '' : 'disabled'}>Use music</button>` : `<button class="plus">${used ? 'Add again' : 'Add to mix'}</button>`}</div></div>`)
    card.ondragstart = event => { dragged = item.id; card.classList.add('drag'); event.dataTransfer!.setData('text/plain', item.id); event.dataTransfer!.effectAllowed = 'copy' }
    card.ondragend = () => { dragged = null; card.classList.remove('drag'); $('#ghost').style.display = 'none' }
    if (simple) {
      within(card, '.sing').onclick = () => mash.choose('vocals', mash.roleOf(item.id).includes('vocals') ? null : item.id)
      within(card, '.band').onclick = () => mash.choose('music', mash.roleOf(item.id).includes('music') ? null : item.id)
    } else within(card, '.plus').onclick = () => place(item, project.tracks.length ? Math.round(view.beat / BAR) * BAR : 0)
    card.querySelector<HTMLElement>('.check')?.addEventListener('click', event => songMenu(event.currentTarget as HTMLElement, item))
    card.querySelector<HTMLElement>('.pill')?.addEventListener('click', event => pickSongKey(event.currentTarget as HTMLElement, item))
    within(card, '.chev').onclick = event => songMenu(event.currentTarget as HTMLElement, item)
    list.append(card)
  }
  if (!list.children.length) list.append(make(`<p style="color:var(--dim);padding:10px;line-height:1.5">${view.query ? 'No songs found.' : 'Your songs will show up here.'}</p>`))
  list.scrollTop = top
}
// How much a song has to change to fit the open mix.
function fitOf(item: LibrarySong) {
  const grid = songGrid(item)
  if (simple || !project.tracks.length || !grid || analyzing.has(item.id)) return null
  const percent = (tempoRatio(grid.bpm, mixBpm(project)) - 1) * 100, steps = fitSemitones(songKey(item), project.key), big = Math.abs(percent) > 8 || Math.abs(steps) > 3, used = project.tracks.some(track => track.songId === item.id)
  const size = `${Math.abs(percent) < 0.05 ? 'Same tempo' : 'Tempo ' + (percent > 0 ? '+' : '−') + Math.abs(percent).toFixed(1) + ' %'}${steps ? ', key ' + signed(steps) : ', same key'}`
  return { kind: used ? 'used' : big ? 'big' : 'good', text: used ? 'In the mix' : big ? 'Big change' : 'Fits', title: `${size} to fit this mix.${big ? ' That is a lot, it may sound unnatural.' : ''}` }
}
function place(item: LibrarySong, at: number, track?: Track) {
  if (!item.duration) return toast('The length of this song is unknown')
  let grown = false
  change(() => {
    const end = projectEnd(project)
    if (track) {
      const copy = songSection(project, track, item, item.duration!, at)
      copy.start = freeStart(project, track, copy.start, sectionBeats(project, track, copy))
      track.sections.push(copy)
      select(track.id, copy.id)
    } else {
      const added = addSong(project, item, item.duration!, at)
      select(added.id, added.sections[0].id)
    }
    grown = projectEnd(project) > end
  })
  loadWaves()
  if (grown) fit()
  const placed = trackOf(), grid = songGrid(item)
  if (!grid) return toast(`The tempo of ${item.name} is unknown. Set its BPM in the ••• menu, then it can follow the mix.`)
  if (!placed?.sync || project.tracks.length < 2) return
  const rate = speed(project, placed), steps = semitones(project, placed, item)
  toast(`${item.name}: ${rate === 1 ? 'tempo already matches' : grid.bpm.toFixed(1) + ' → ' + (grid.bpm * rate).toFixed(1) + ' BPM'}${steps ? ', key ' + signed(steps) : ', key fits'}`)
}

/* ---------- drawing: tracks ---------- */
type Lane = { canvas: HTMLCanvasElement, lane: HTMLElement, track: Track, stem: StemKey | null }
let lanes: Lane[] = []
// The line under the song name: what happens with its tempo and key.
function tempoLine(track: Track): { text: string, warn?: boolean, title?: string } {
  const item = song(track.songId), grid = songGrid(item), doubt = doubtful(item), waiting = engine.state(track)
  if (!item) return { text: 'This song is no longer in the library', warn: true }
  if (waiting) return { text: waiting === 'loading' ? 'Loading sound…' : 'Adjusting sound…', title: 'You can keep working. The pitch may be slightly off until this is done.' }
  if (!grid) return { text: 'Tempo unknown', warn: true, title: 'Set the BPM in the ••• menu of this song' }
  if (doubt) return { text: `${doubt.typed} BPM typed in, measured ${doubt.found.toFixed(1)}`, warn: true, title: 'Open the ••• menu of this song to fix its tempo' }
  const steps = semitones(project, track, item), key = steps ? ', key ' + signed(steps) : ''
  if (!track.sync && tempoRatio(grid.bpm, mixBpm(project)) !== 1) return { text: grid.bpm.toFixed(1) + ', not synced' + key, warn: true, title: 'This song keeps its own tempo and drifts away from the others' }
  const rate = speed(project, track), text = (rate === 1 ? grid.bpm.toFixed(1) + ' BPM' : `${grid.bpm.toFixed(1)} → ${(grid.bpm * rate).toFixed(1)}`) + key
  return grid.steady ? { text } : { text: text + ', uneven', warn: true, title: 'The beat of this song shifts after breaks, or the drummer is live. Split it there and move the next part.' }
}
function drawStatus() {
  drawPlay()
  for (const track of project.tracks) {
    const label = document.querySelector<HTMLElement>(`[data-track="${track.id}"] .tempo`), line = tempoLine(track)
    if (label) { label.textContent = line.text; label.title = line.title ?? ''; label.classList.toggle('warn', !!line.warn) }
  }
}
function caption(track: Track, section: Section) {
  const on = STEMS.filter(stem => section.on[stem] && hasSound(track.songId, stem)), all = STEMS.filter(stem => hasSound(track.songId, stem))
  if (!on.length) return 'off'
  if (on.length === all.length) return 'All'
  if (!section.on.vocals && on.length === all.length - 1 && all.includes('vocals')) return 'Instrumental'
  return on.map(stem => STEM_LABEL[stem]).join(' + ')
}
const fader = (channel: Channel, name: string) => `<input type="range" min="0" max="100" value="${Math.round(channel.volume * 80)}" title="Volume, double-click to reset" aria-label="Volume of ${esc(name)}"><output class="vol num" >${db(channel.volume)} dB</output>`
const buttons = (channel: Channel, name: string) => `<button class="sq m ${channel.muted ? 'on' : ''}" title="Mute" aria-label="Mute ${esc(name)}" aria-pressed="${channel.muted}">M</button><button class="sq s ${channel.solo ? 'on' : ''}" title="Solo" aria-label="Solo ${esc(name)}" aria-pressed="${channel.solo}">S</button>`
function bindChannel(row: HTMLElement, channel: Channel) {
  within(row, '.m').onclick = () => change(() => { channel.muted = !channel.muted })
  within(row, '.s').onclick = () => change(() => { channel.solo = !channel.solo })
  const slider = within<HTMLInputElement>(row, 'input')
  let before = state()
  slider.onpointerdown = slider.onkeydown = () => { before = state() }
  slider.oninput = () => { channel.volume = Number(slider.value) / 80; within(row, '.vol').textContent = db(channel.volume) + ' dB'; engine.update(heard()); paint() }
  slider.onchange = () => { commit(before); draw() }
  slider.ondblclick = () => change(() => { channel.volume = 1 })
}
function pick(row: string) { select(row); draw() }
function drawRows() {
  const rows = $('#rows'), top = rows.scrollTop
  rows.textContent = ''
  lanes = []
  for (const track of project.tracks) {
    const item = song(track.songId), grid = songGrid(item), name = item?.name ?? 'Missing song', line = tempoLine(track)
    const whole = track.sections.filter(section => !section.part), is = (stems: Stems) => whole.length > 0 && whole.every(section => isSame(section.on, stems, track.songId))
    // All, Vocals or Instr. is lit for the whole song, so its sections do not repeat it.
    const plain = is(ALL) || is(VOCALS) || is(INSTRUMENTAL)
    const row = make(`<div class="row songrow ${view.row === track.id ? 'sel' : ''} ${item ? '' : 'gone'}" data-track="${track.id}" style="--k:${colorOf(track)}"><div class="h"><div class="t"><button class="chev" aria-label="Stems of ${esc(name)}" aria-expanded="${track.open}" title="Show stems">${track.open ? '▼' : '▶'}</button><b title="${esc(name)}">${esc(name)}</b>${buttons(track, name)}</div>
      <div class="l"><button class="sync ${track.sync && grid ? 'on' : ''}" ${grid ? '' : 'disabled'} aria-pressed="${track.sync}" aria-label="Sync ${esc(name)}" title="The song follows the tempo of the mix and its bars line up">SYNC</button><span class="tempo num ${line.warn ? 'warn' : ''}" title="${esc(line.title ?? '')}">${esc(line.text)}</span></div>
      <div class="l"><span class="seg"><button data-m="all" class="${is(ALL) ? 'on' : ''}">All</button><button data-m="vocals" class="${is(VOCALS) ? 'on' : ''}">Vocals</button><button data-m="instrumental" class="${is(INSTRUMENTAL) ? 'on' : ''}">Instr.</button></span>${fader(track, name)}</div></div><div class="lane ${plain ? 'plain' : ''}"><canvas></canvas></div></div>`)
    within(row, '.chev').onclick = () => { track.open = !track.open; queueSave(); draw() }
    row.querySelectorAll<HTMLButtonElement>('.seg button').forEach(button => {
      button.onclick = () => change(() => { for (const section of whole) section.on = { ...(button.dataset.m === 'all' ? ALL : button.dataset.m === 'vocals' ? VOCALS : INSTRUMENTAL) } })
    })
    within(row, '.sync').onclick = () => {
      change(() => setSync(project, track, item, !track.sync))
      if (!track.sync) toast('SYNC is off: the song keeps its own tempo and drifts away from the others')
    }
    bindChannel(row, track)
    within(row, '.h').onmousedown = event => { if (!(event.target as Element).closest('button,input')) pick(track.id) }
    rows.append(row)
    bindLane(within(row, '.lane'), track, null)
    if (!track.open) continue
    const empty: string[] = []
    for (const stem of STEMS) {
      if (!stemOf(item, stem)) continue
      if (!hasSound(track.songId, stem)) { empty.push(STEM_LABEL[stem]); if (!view.showEmpty) continue }
      const id = track.id + '/' + stem, channel = track.stems[stem]
      const line = make(`<div class="row stem ${view.row === id ? 'sel' : ''}" data-stem="${stem}" style="--k:${colorOf(track)}"><div class="h"><b>${STEM_LABEL[stem]}</b>${fader(channel, STEM_LABEL[stem])}${buttons(channel, STEM_LABEL[stem])}</div><div class="lane"><canvas></canvas></div></div>`)
      bindChannel(line, channel)
      within(line, '.h').onmousedown = event => { if (!(event.target as Element).closest('button,input')) pick(id) }
      rows.append(line)
      bindLane(within(line, '.lane'), track, stem)
    }
    if (empty.length) {
      const note = make(`<div class="hid">${empty.join(', ')}: empty. <button>${view.showEmpty ? 'Hide' : 'Show'}</button></div>`)
      within(note, 'button').onclick = () => { view.showEmpty = !view.showEmpty; draw() }
      rows.append(note)
    }
  }
  if (!project.tracks.length) {
    const others = store.projects.filter(item => item !== project && item.tracks.length).length
    const box = make(`<div id="welcome"><b>${library.length ? 'This mix is empty' : 'Start by adding a song on the left'}</b>${library.length ? 'Drag a song from the list into it. The first song sets the tempo.' : 'It is split into vocals, drums, bass, guitar, piano and other. Your files stay on this computer.'}${library.length > 1 || others ? `<p>${library.length > 1 ? `<button class="quick">${SPARK}Make a quick mashup</button>` : ''}${others ? '<button class="other">Open another mix</button>' : ''}</p>` : ''}</div>`)
    box.querySelector<HTMLElement>('.quick')?.addEventListener('click', () => { showScreen(true); queueSave() })
    box.querySelector<HTMLElement>('.other')?.addEventListener('click', event => mixMenu(event.currentTarget as HTMLElement))
    rows.append(box)
  }
  rows.append(make('<div id="empty">Drag a song from the list here</div>'), make('<div id="head"></div>'), make('<div id="ghost"></div>'))
  rows.scrollTop = top
}
function isPicked(row: string, section: Section) {
  return picks().some(item => item.id === section.id && (section.part || item.row === row || item.row === row.split('/')[0]))
}
function bindLane(lane: HTMLElement, track: Track, stem: StemKey | null) {
  lanes.push({ canvas: within<HTMLCanvasElement>(lane, 'canvas'), lane, track, stem })
  const row = stem ? track.id + '/' + stem : track.id
  const shown = track.sections.filter(section => !section.part || !stem || section.part === stem).sort((a, b) => Number(!!a.part) - Number(!!b.part))
  const marked = STEMS.filter(key => track.sections.some(section => section.part === key)), tall = Math.min(17, 82 / marked.length)
  for (const section of shown) {
    const own = section.part ?? stem, on = own ? section.on[own] : STEMS.some(key => section.on[key]), mark = !!section.part && !stem
    const title = section.part ? `Only ${STEM_LABEL[section.part]}. It plays instead of the original, which comes back when you move or delete this.`
      : stem ? 'Double-click: turn this stem on or off in this section only' : 'Drag to move, drag the edges to trim. ' + local('Option + drag makes a copy.')
    const text = section.part ? (mark ? STEM_LABEL[section.part] : 'Pasted') : stem ? (on ? '' : 'off') : caption(track, section)
    const named = stem || section.part ? [] : songParts(song(track.songId)).filter(part => part.end > section.a + 0.05 && part.start < section.b - 0.05)
    const box = make(`<div class="clip ${named.length ? 'named' : ''} ${section.part ? 'part' : ''} ${mark ? 'mark' : ''} ${isPicked(row, section) ? 'sel' : ''} ${on ? '' : 'off'}" data-id="${section.id}" title="${esc(title)}"><span class="cap">${text}</span>${named.length ? '<div class="names"></div>' : ''}<div class="e l"></div><div class="e r"></div></div>`)
    for (const part of named) within(box, '.names').append(partName(track, section, part))
    // Parts of different stems lie above each other in the row of the song.
    if (mark) box.style.cssText = `bottom:${5 + marked.indexOf(section.part!) * tall}px;height:${tall - 1}px`
    box.onmousedown = event => {
      if (event.button || (MAC && event.ctrlKey)) return
      event.preventDefault()
      event.stopPropagation()
      const edge = (event.target as Element).classList
      if (event.shiftKey) selectRange(event, row, section)
      else grab(event, track, section, own, edge.contains('l') && edge.contains('e') ? 'left' : edge.contains('r') && edge.contains('e') ? 'right' : 'move')
    }
    if (stem && !section.part) box.ondblclick = () => change(() => { section.on[stem] = !section.on[stem] })
    if (mark) box.ondblclick = () => { track.open = true; queueSave(); draw() }
    lane.append(box)
  }
  lane.oncontextmenu = event => {
    event.preventDefault()
    const target = event.target as Element, id = target.closest<HTMLElement>('.clip')?.dataset.id, section = shown.find(item => item.id === id), beat = beatAt(event), range = view.range
    const part = songParts(song(track.songId)).find(item => String(item.start) === target.closest<HTMLElement>('.names button')?.dataset.part)
    // What is already selected stays selected when it is clicked.
    if (!(range && range.rows.includes(row) && beat >= range.from && beat <= range.to) && !(section && isPicked(row, section))) select(section?.part ? track.id + '/' + section.part : row, section?.id ?? null)
    draw()
    laneMenu(new DOMRect(event.clientX, event.clientY - 4, 0, 0), track, stem, beat, part)
  }
  lane.onmousedown = event => {
    if (event.button || (MAC && event.ctrlKey) || (event.target as Element).closest('.clip')) return
    if (event.shiftKey) { event.preventDefault(); return selectRange(event, row) }
    select(view.row)
    seek(event)
    draw()
  }
}
function partName(track: Track, section: Section, part: Part) {
  const a = Math.max(part.start, section.a), b = Math.min(part.end, section.b), all = section.b - section.a, label = PART_LABEL[part.kind]
  const name = make(`<button class="k-${part.kind}" data-part="${part.start}" data-short="${label[0]}" style="left:${(a - section.a) / all * 100}%;width:${(b - a) / all * 100}%" title="${label}. Click to select it, right-click for more."><span>${label}</span></button>`)
  const reach = () => {
    const at = (time: number) => section.start + toBeats(project, (time - section.a) / speed(project, track)), beat = (value: number) => view.snap && Math.abs(value - Math.round(value)) < 0.25 ? Math.round(value) : value
    return { from: beat(at(a)), to: beat(at(b)) }
  }
  // A drag still moves the whole section, so the part is selected only by a click that did not move.
  name.onmousedown = event => {
    if (event.button || (MAC && event.ctrlKey)) return event.stopPropagation()
    if (!event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    const { from, to } = reach(), old = view.range?.rows.length === 1 && view.range.rows[0] === track.id ? view.range : { from, to }
    selectPart(track, Math.min(old.from, from), Math.max(old.to, to))
  }
  let pressed = 0
  name.addEventListener('mousedown', event => { pressed = event.clientX })
  name.onclick = event => { if (!event.shiftKey && Math.abs(event.clientX - pressed) < 3) { const { from, to } = reach(); selectPart(track, from, to) } }
  return name
}
function selectPart(track: Track, from: number, to: number) {
  select(track.id)
  view.range = { rows: [track.id], from, to }
  draw()
}
// Right-click: the same commands as in the row above, but at the mouse instead of the red line.
function laneMenu(at: DOMRect, track: Track, stem: StemKey | null, beat: number, part?: Part) {
  const found = targets().length > 0
  const box = pop(at, local(`<button class="it" data-do="split" ${found ? '' : 'disabled'}>Split here</button><button class="it" data-do="paste" ${clipboard ? '' : 'disabled'}>Paste here</button><hr><button class="it" data-do="copy" ${found ? '' : 'disabled'}>Copy<span class="k">⌘C</span></button><button class="it" data-do="cut" ${found ? '' : 'disabled'}>Cut<span class="k">⌘X</span></button><button class="it" data-do="twice" ${found ? '' : 'disabled'}>Duplicate<span class="k">D</span></button>${part ? `<hr><button class="it" data-do="part">Rename “${PART_LABEL[part.kind]}”…</button>` : ''}<hr><button class="it bad" data-do="delete" ${found ? '' : 'disabled'}>Delete<span class="k">⌫</span></button>`))
  const run: Record<string, () => void> = {
    split: () => splitTrack(track, stem, onGrid(beat), 'This is too close to the edge to split'), paste: () => paste(clipboard, onGrid(beat)),
    copy: () => void copy(), cut: cutOut, twice: duplicate, part: () => partMenu(at, track.songId, part!), delete: remove,
  }
  box.querySelectorAll<HTMLElement>('[data-do]').forEach(button => { button.onclick = () => { closePop(); run[button.dataset.do!]() } })
}
function partMenu(at: Spot, songId: string, part: Part) {
  // The borders on the screen are moved to the nearest bar; the server knows the measured ones.
  const real = song(songId)?.parts?.find(item => Math.abs(item.start - part.start) < 2 && item.kind === part.kind) ?? part, found = real.found ?? real.kind
  const box = pop(at, `<h4>What is this part?</h4><div class="kinds">${PART_KINDS.map(kind => `<button data-kind="${kind}" class="${kind === part.kind ? 'on' : ''}"><i class="k-${kind}"></i>${PART_LABEL[kind]}</button>`).join('')}</div>${real.fixed ? `<hr><button class="it" data-kind="">Use the found name<span class="k">${PART_LABEL[found]}</span></button>` : ''}`)
  box.querySelectorAll<HTMLElement>('[data-kind]').forEach(button => {
    button.onclick = async () => {
      closePop()
      try { await renamePart(songId, real.start, (button.dataset.kind || null) as Part['kind'] | null); library = await loadLibrary(); draw() } catch (error) { toast(message(error)) }
    }
  })
}
const beatAt = (event: MouseEvent) => Math.max(0, (event.clientX - $('#rule').getBoundingClientRect().left + view.x) / view.zoom)
const rowOf = ({ track, stem }: Lane) => stem ? track.id + '/' + stem : track.id
// Shift + click adds a section to the selection, Shift + drag selects a range, also across several tracks.
function selectRange(event: MouseEvent, row: string, section?: Section) {
  const x = event.clientX, anchor = beatAt(event), start = lanes.findIndex(lane => rowOf(lane) === row)
  let moved = false
  const onMove = (next: MouseEvent) => {
    if (!moved && Math.abs(next.clientX - x) < 4) return
    moved = true
    const under = lanes.findIndex(({ lane }) => { const box = lane.getBoundingClientRect(); return next.clientY >= box.top && next.clientY < box.bottom })
    const end = under < 0 ? start : under, rows = lanes.slice(Math.min(start, end), Math.max(start, end) + 1).map(rowOf)
    const a = Math.min(anchor, beatAt(next)), b = Math.max(anchor, beatAt(next)), step = view.snap
    select(row)
    view.range = { rows: rows.filter(item => !item.includes('/') || !rows.includes(item.split('/')[0])),
      from: step ? Math.floor(a / step + 1e-6) * step : a, to: step ? Math.ceil(b / step - 1e-6) * step : b }
    document.querySelectorAll('.clip.sel').forEach(box => box.classList.remove('sel'))
    layout()
  }
  const onUp = () => {
    removeEventListener('mousemove', onMove)
    removeEventListener('mouseup', onUp)
    if (!moved && section) {
      const id = section.id, owner = section.part ? row.split('/')[0] + '/' + section.part : row, list = picks(), next = list.some(item => item.id === id) ? list.filter(item => item.id !== id) : [...list, { row: owner, id }]
      select(next[0]?.row ?? owner, next[0]?.id ?? null)
      view.more = next.slice(1)
    } else if (!moved) select(row)
    draw()
  }
  addEventListener('mousemove', onMove)
  addEventListener('mouseup', onUp)
}
function grab(event: MouseEvent, track: Track, section: Section, stem: StemKey | null, kind: 'move' | 'left' | 'right') {
  const before = state(), x = event.clientX, from = { ...section }, size = sectionBeats(project, track, section), rate = speed(project, track), row = stem ? track.id + '/' + stem : track.id, total = length(track.songId)
  const several = kind === 'move' && view.more.length > 0 && picks().some(item => item.id === section.id), copying = kind === 'move' && event.altKey
  let moved = false, moving: { track: Track, section: Section, stem: StemKey | null, start: number }[] = []
  // Redraw a little later, so a double-click still lands on the same element.
  if (!several && (view.section !== section.id || view.row !== row || view.more.length || view.range)) {
    select(row, section.id)
    for (const { lane, track: owner, stem: key } of lanes) for (const item of owner.sections) lane.querySelector(`[data-id="${item.id}"]`)?.classList.toggle('sel', isPicked(key ? owner.id + '/' + key : owner.id, item))
    layout()
    drawMix()
    drawTools()
  }
  const others = track.sections.filter(item => item !== section && item.part === section.part)
  const floor = Math.max(0, ...others.filter(item => item.start < from.start).map(item => sectionEnd(project, track, item)))
  const ceiling = Math.min(Infinity, ...others.filter(item => item.start > from.start).map(item => item.start))
  const reach = () => 6 / view.zoom
  const begin = () => {
    const chosen = targets()
    if (copying) {
      // The copies float over everything while they are dragged and take their place when they are dropped.
      const board = copyTargets(project, chosen, false), origin = Math.min(...chosen.map(item => item.from))
      if (board) moving = pasteClips(project, board, origin, clip => trackOf(clip.track.id)!, false).map(item => ({ ...item, start: item.section.start }))
      view.section = null
      view.more = []
      drawRows()
    } else if (several) moving = chosen.map(item => ({ track: item.track, section: item.section!, stem: item.stem, start: item.section!.start }))
  }
  const onMove = (next: MouseEvent) => {
    if (!moved && Math.abs(next.clientX - x) < 3) return
    if (!moved) { moved = true; view.hold = true; begin() }
    const delta = (next.clientX - x) / view.zoom, step = next.metaKey || (!MAC && next.ctrlKey) ? 0 : view.snap
    const snap = (value: number) => { const line = step ? Math.round(value / step) * step : value; return Math.abs(line - value) <= reach() ? line : value }
    if (kind === 'move') {
      const start = magnet(project, track, song(track.songId), from, from.start + delta, step, reach())
      if (copying) for (const item of moving) item.section.start = item.start + Math.max(start - from.start, -Math.min(...moving.map(entry => entry.start)))
      else if (several) {
        for (const item of moving) item.section.start = item.start
        shiftMany(project, moving, start - from.start)
      } else section.start = freeStart(project, track, start, size, section)
    } else if (kind === 'left') {
      const earliest = Math.max(floor, from.start - toBeats(project, from.a / rate))
      section.start = Math.max(earliest, Math.min(from.start + size - MIN_BEATS, snap(from.start + delta)))
      section.a = Math.max(0, from.a + toSeconds(project, section.start - from.start) * rate)
    } else {
      const latest = Math.min(ceiling, from.start + toBeats(project, (total - from.a) / rate))
      const end = Math.min(latest, Math.max(from.start + MIN_BEATS, snap(from.start + size + delta)))
      section.b = Math.min(total, from.a + toSeconds(project, end - from.start) * rate)
    }
    layout()
  }
  const onUp = () => {
    removeEventListener('mousemove', onMove)
    removeEventListener('mouseup', onUp)
    view.hold = false
    if (copying && moving.length) {
      const fresh = moving.map(item => item.section)
      for (const item of moving) clear(project, item.track, item.stem, item.section.start, sectionEnd(project, item.track, item.section), fresh)
      choose(moving)
    } else if (several && !moved) select(row, section.id)
    if (commit(before) || several || copying) draw()
    else window.setTimeout(() => { if (view.section === section.id) drawRowsSoon() }, 260)
  }
  addEventListener('mousemove', onMove)
  addEventListener('mouseup', onUp)
}
// Selects what was just pasted. Parts that came along with a whole song are not listed on their own.
function choose(placed: { track: Track, section: Section, stem: StemKey | null }[]) {
  const main = placed.filter(item => item.stem || !item.section.part), list = (main.length ? main : placed).map(({ track, section, stem }) => ({ row: section.part || stem ? track.id + '/' + (section.part ?? stem) : track.id, id: section.id }))
  select(list[0]?.row ?? view.row, list[0]?.id ?? null)
  view.more = list.slice(1)
}
function drawRowsSoon() { for (const { lane, track, stem } of lanes) lane.parentElement!.classList.toggle('sel', (stem ? track.id + '/' + stem : track.id) === view.row) }

/* ---------- drawing: waveforms and ruler ---------- */
const AMP = Float32Array.from({ length: 256 }, (_, value) => (value / 255) ** 2 * 1.5)
const mixed = (a: string, b: string, part: number) => {
  const rgb = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)), to = rgb(b)
  return 'rgb(' + rgb(a).map((value, i) => Math.round(value * (1 - part) + to[i] * part)).join(',') + ')'
}
function prepare(canvas: HTMLCanvasElement): [CanvasRenderingContext2D, number, number] {
  const ratio = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio) }
  const g = canvas.getContext('2d')!
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  g.clearRect(0, 0, w, h)
  return [g, w, h]
}
const barStep = () => [1, 2, 4, 8, 16, 32, 64, 128].find(step => step * BAR * view.zoom >= 64) ?? 256
function paint() {
  const step = barStep()
  {
    const [g, w, h] = prepare($<HTMLCanvasElement>('#rule canvas'))
    for (let index = Math.floor(view.x / view.zoom / BAR / step) * step; ; index += step) {
      const x = index * BAR * view.zoom - view.x
      if (x > w) break
      g.fillStyle = '#55555e'; g.fillRect(x, h - 8, 1, 8)
      g.font = '500 12px "Helvetica Neue",sans-serif'; g.fillStyle = '#d5d5da'; g.fillText(String(index + 1), x + 5, 14)
      g.font = '11px "Helvetica Neue",sans-serif'; g.fillStyle = '#84848d'; g.fillText(time(index * BAR), x + 5, 27)
    }
  }
  for (const { canvas, track, stem } of lanes) {
    const [g, w, h] = prepare(canvas), wave = waves.get(track.songId), color = colorOf(track), middle = h / 2, room = h / 2 - 7
    g.fillStyle = '#1f1f24'
    for (let index = Math.floor(view.x / view.zoom / BAR / step) * step; ; index += step) { const x = index * BAR * view.zoom - view.x; if (x > w) break; g.fillRect(x, 0, 1, h) }
    if (step === 1) {
      g.fillStyle = '#18181c'
      for (let beat = Math.floor(view.x / view.zoom); ; beat++) { const x = beat * view.zoom - view.x; if (x > w) break; if (beat % BAR) g.fillRect(x, 0, 1, h) }
    }
    if (!wave?.ready) continue
    for (const section of stem ? stemPieces(project, track, stem) : track.sections.filter(item => !item.part)) {
      const left = section.start * view.zoom - view.x, right = sectionEnd(project, track, section) * view.zoom - view.x, rate = speed(project, track)
      const x0 = Math.max(0, Math.floor(left)), x1 = Math.min(w, right)
      const stems = (stem ? [stem] : STEMS).filter(key => section.on[key] && wave.data[key])
      if (x1 <= 0 || x0 >= w || !stems.length) continue
      const perPixel = toSeconds(project, 1) / view.zoom * rate * PEAK_RATE, at = (x: number) => (section.a + toSeconds(project, (x + view.x) / view.zoom - section.start) * rate) * PEAK_RATE
      const single = stems.length === 1, outer = new Path2D(), inner = new Path2D(), voice = new Path2D()
      const gains = stems.map(key => track.volume * track.stems[key].volume / wave.top)
      const boost = single ? 1.5 : 1.05, size = (value: number) => Math.min(1, value ** 0.8 * boost) * room
      for (let x = x0; x < x1; x++) {
        const i0 = Math.max(0, Math.floor(at(x))), i1 = Math.max(i0 + 1, Math.floor(at(x) + perPixel))
        let peak = 0, level = 0, vocal = 0
        stems.forEach((key, index) => {
          const { peak: p, level: l } = wave.data[key]!, end = Math.min(i1, p.length)
          let top = 0, average = 0, sum = 0
          for (let i = i0; i < end; i++) { const value = AMP[p[i]]; if (value > top) top = value; average += value; sum += AMP[l[i]] }
          if (end <= i0) return
          const high = (top + average / (end - i0)) / 2 * gains[index], mean = sum / (end - i0) * gains[index]
          if (high > peak) peak = high
          if (key === 'vocals' && !single) vocal = mean
          else level = Math.hypot(level, mean)
        })
        const a = size(peak), b = size(level * 0.8), c = vocal ? size(vocal * 1.5) : 0
        outer.rect(x, middle - a, 1, a * 2 + 0.6)
        inner.rect(x, middle - b, 1, b * 2 + 0.6)
        if (c > 1) voice.rect(x, middle - c, 1, c * 2)
      }
      const heard = stems.some(key => audible(project, track, key)) ? 1 : 0.28
      g.globalAlpha = heard; g.fillStyle = mixed(color, '#0b0b0c', 0.58); g.fill(outer)
      g.fillStyle = mixed(color, single ? '#ffffff' : '#0b0b0c', 0.12); g.fill(inner)
      g.globalAlpha = heard * 0.85; g.fillStyle = '#fff'; g.fill(voice); g.globalAlpha = 1
    }
  }
}
const smallest = () => Math.max(0.05, view.width / (Math.max(projectEnd(project), 16 * BAR) + 8))
function layout() {
  view.width = $('#rule').clientWidth
  // The view stays still during a drag, even when the mix gets longer or shorter.
  if (!view.hold) {
    if (view.fit) { view.zoom = smallest(); view.x = 0 }
    view.zoom = Math.max(smallest(), view.zoom)
    view.x = Math.max(0, Math.min(view.x, (Math.max(projectEnd(project), 16 * BAR) + 16) * view.zoom - view.width))
  }
  $<HTMLInputElement>('#zoom').value = String(Math.log(view.zoom / smallest()) / Math.log(60 / smallest()) * 100)
  for (const { lane, track } of lanes) for (const section of track.sections) {
    const box = within(lane, `[data-id="${section.id}"]`)
    if (box) { box.style.left = section.start * view.zoom - view.x + 'px'; box.style.width = Math.max(3, sectionBeats(project, track, section) * view.zoom - 1) + 'px' }
  }
  document.querySelectorAll('.range').forEach(item => item.remove())
  if (view.range) for (const item of lanes) if (view.range.rows.includes(rowOf(item))) {
    const box = make('<div class="range"></div>')
    box.style.left = view.range.from * view.zoom - view.x + 'px'
    box.style.width = (view.range.to - view.range.from) * view.zoom + 'px'
    item.lane.append(box)
  }
  paint()
  drawHead()
}
function fit() { view.fit = true; layout() }
function zoomTo(value: number, anchor = Math.max(0, Math.min(view.width, view.beat * view.zoom - view.x))) {
  const beat = (anchor + view.x) / view.zoom
  view.zoom = Math.max(smallest(), Math.min(60, value))
  view.fit = view.zoom <= smallest() * 1.001
  view.x = beat * view.zoom - anchor
  layout()
}
function drawHead() {
  if (simple) {
    const mix = heard(), beat = toBeats(mix, engine.seconds), clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
    within($('#pos'), 'b').textContent = bar(beat) + '.' + (Math.floor((beat + 1e-6) % BAR) + 1)
    within($('#pos'), 'span').textContent = clock(engine.seconds) + ' / ' + clock(toSeconds(mix, projectEnd(mix)))
    return mash.head()
  }
  const x = view.beat * view.zoom - view.x, head = $('#head'), side = $('#rule').offsetLeft - $('#rows').offsetLeft
  head.style.display = x < 0 || x > view.width ? 'none' : 'block'
  head.style.left = side + x + 'px'
  head.style.height = Math.max($('#rows').clientHeight, $('#empty').offsetTop) + 'px'
  within($('#pos'), 'b').textContent = bar(view.beat) + '.' + (Math.floor((view.beat + 1e-6) % BAR) + 1)
  within($('#pos'), 'span').textContent = time(view.beat) + ' / ' + time(projectEnd(project))
}
const held = [0, 0]
function drawMeter() {
  const peaks = engine.peaks()
  document.querySelectorAll<HTMLElement>('#meter i').forEach((line, i) => {
    held[i] = Math.max(peaks[i], held[i] * 0.9)
    const level = held[i] < 0.001 ? 0 : Math.max(0, Math.min(1, 1 + 20 * Math.log10(held[i]) / 48))
    within(line, 'u').style.clipPath = `inset(0 ${100 - level * 100}% 0 0)`
    line.classList.toggle('clip', held[i] >= 1)
  })
}
function seek(event: MouseEvent) {
  const beat = (event.clientX - $('#rule').getBoundingClientRect().left + view.x) / view.zoom
  view.beat = Math.max(0, view.snap ? Math.round(beat / view.snap) * view.snap : beat)
  engine.seek(toSeconds(project, view.beat))
  drawHead()
}

/* ---------- drawing: selection ---------- */
function drawMix() {
  const panel = $('#mix')
  panel.textContent = ''
  const track = trackOf(), stem = view.row.split('/')[1] as StemKey | undefined
  if (!track) return void panel.append(make(`<div class="grp"><h3>${project.tracks.length ? 'Click a track or a section to adjust it.' : 'Songs you add to the mix are adjusted here.'}</h3></div>`))
  const item = song(track.songId), section = track.sections.find(entry => entry.id === view.section)
  // A song that is not cut is one section, so it offers both: what belongs to the song and what belongs to the section.
  const uncut = !!section && track.sections.length === 1, whole = !view.range && (!section || uncut)
  panel.classList.toggle('uncut', uncut && whole)
  panel.style.setProperty('--k', colorOf(track))
  // Only what belongs to the selection is shown: the key is one for the whole song, so a part of it does not offer it.
  const name = make(`<div class="grp who"><h3>${whole ? stem ? 'Stem' : 'Song' : 'Part of'}</h3><div><b title="${esc(item?.name ?? '')}">${whole && stem ? STEM_LABEL[stem] : esc(item?.name ?? 'Missing song')}</b>${whole ? `<span>${esc(stem ? item?.name ?? '' : item?.artist || 'Unknown artist')}</span>` : '<button class="link">Adjust the whole song</button>'}</div></div>`)
  name.querySelector<HTMLElement>('.link')?.addEventListener('click', () => pick(track.id))
  panel.append(name)
  if (!view.range) {
    const move = make(`<div class="grp"><h3>Timing of ${view.more.length ? 'these sections' : section && !uncut ? 'this section' : 'the whole song'}</h3><div class="step move"><button data-d="-1" data-u="beat" title="Shift + left arrow">1 beat earlier</button><button data-d="-1" data-u="ms" title="10 milliseconds (left arrow)">A bit earlier</button><button data-d="1" data-u="ms" title="10 milliseconds (right arrow)">A bit later</button><button data-d="1" data-u="beat" title="Shift + right arrow">1 beat later</button></div></div>`)
    move.querySelectorAll<HTMLElement>('button').forEach(button => { button.onclick = () => nudge(Number(button.dataset.d), button.dataset.u as 'ms' | 'beat') })
    panel.append(move)
  }
  if (whole) {
    const own = songKey(item), steps = semitones(project, track, item)
    const note = !own ? 'Original key unknown' : steps ? `${signed(steps)} from ${keyName(own)}, drums unchanged` : `Original key${unsureKey(item) ? ', not sure' : ''}`
    const tone = make(`<div class="grp"><h3>Key of the song</h3><div class="step tone"><button aria-label="Lower key">−</button><b class="num">${own ? keyName(shiftKey(own, steps)) : signed(steps)}</b><button aria-label="Higher key">+</button><button class="sync ${track.auto ? 'on' : ''}" aria-pressed="${track.auto}" title="When on, the program picks the smallest shift that fits the key of the mix">Match key</button><span class="note">${note}</span></div></div>`)
    const pitch = (value: number) => change(() => { track.semitones = Math.max(-12, Math.min(12, value)); track.auto = false })
    const [lower, higher, auto] = tone.querySelectorAll<HTMLButtonElement>('button')
    lower.onclick = () => pitch(steps - 1)
    higher.onclick = () => pitch(steps + 1)
    auto.onclick = () => change(() => { track.semitones = steps; track.auto = !track.auto })
    panel.append(tone)
  }
  const chosen = targets(), bars = (from: number, to: number) => `bars ${bar(from + 0.01)} to ${bar(to - 0.01)}`
  const say = (head: string, text: string) => void panel.append(make(`<div class="grp"><h3>${esc(head)}</h3><span style="color:var(--soft);max-width:56ch">${esc(text)}</span></div>`))
  if (view.range) return say(`Selected: ${bars(view.range.from, view.range.to)}, ${chosen.map(target => target.stem ? STEM_LABEL[target.stem] : song(target.track.songId)?.name ?? '').join(', ')}`, local('Copy it with Cmd+C, cut with Cmd+X or remove with Delete. Paste puts it at the red line.'))
  if (chosen.length > 1) return say(`${chosen.length} sections selected`, 'They are copied, moved and deleted together.')
  if (!section) return say('To change only a part of the song', 'Click a section on the track, or right-click it. Shift + drag selects any range.')
  if (section.part) return say(`${STEM_LABEL[section.part]} only, ${bars(section.start, sectionEnd(project, track, section))}`, `It plays instead of the original ${STEM_LABEL[section.part].toLowerCase()} here. Delete it and the original comes back.`)
  const group = make(`<div class="grp"><h3>What plays${uncut ? '' : ` in bars ${bar(section.start + 0.01)} to ${bar(sectionEnd(project, track, section) - 0.01)}`}?</h3><div class="chips"></div></div>`)
  for (const key of STEMS) {
    if (!hasSound(track.songId, key)) continue
    const chip = make(`<button class="${section.on[key] ? 'on' : ''}" aria-pressed="${section.on[key]}">${STEM_LABEL[key]}</button>`)
    chip.onclick = () => change(() => { section.on[key] = !section.on[key] })
    within(group, '.chips').append(chip)
  }
  panel.append(group)
}
function drawTools() {
  const found = targets().length > 0
  $<HTMLButtonElement>('#dup').disabled = $<HTMLButtonElement>('#copy').disabled = !found
  $<HTMLButtonElement>('#paste').disabled = !clipboard
  $<HTMLButtonElement>('#del').disabled = !found && !project.tracks.some(track => track.id === view.row)
  $<HTMLButtonElement>('#cut').disabled = !project.tracks.length
  $<HTMLButtonElement>('#undo').disabled = !undo.length
  $<HTMLButtonElement>('#redo').disabled = !redo.length
  document.querySelectorAll<HTMLElement>('#snap button').forEach(button => button.classList.toggle('on', Number(button.dataset.v) === view.snap))
  within($('#proj'), 'b').textContent = project.name
  $('#proj').title = project.name + '. Click to open, duplicate, rename or delete a mix.'
  const empty = !project.tracks.length
  $('#bpm').textContent = empty || project.bpm === null ? '—' : project.bpm.toFixed(1)
  $('#key').textContent = empty || !project.key ? '—' : keyName(project.key)
  for (const id of ['#slower', '#faster', '#bpm', '#key']) $<HTMLButtonElement>(id).disabled = empty
}
let starting = false
function drawPlay() {
  const button = $('#play')
  button.innerHTML = engine.playing ? PAUSE : PLAY
  button.classList.toggle('on', engine.playing)
  button.classList.toggle('wait', starting)
  button.setAttribute('aria-label', engine.playing ? 'Pause' : 'Play')
}
function draw() {
  drawList()
  if (simple) { mash.draw(); drawPlay(); drawHead(); return }
  drawTools(); drawRows(); drawMix(); drawPlay(); drawExport(); layout()
}

/* ---------- actions ---------- */
async function togglePlay() {
  if (engine.playing) { engine.pause(); if (simple) mash.draw(); else view.beat = toBeats(project, engine.seconds); drawPlay(); drawHead(); return }
  if (starting) return
  if (!heard().tracks.length) return toast(simple ? 'Make a mashup first' : 'Add a song first')
  starting = true
  drawPlay()
  if (simple) mash.draw()
  try { await engine.play(heard()) } catch (error) { toast(message(error)) }
  starting = false
  drawPlay()
  if (simple) mash.draw()
  requestAnimationFrame(tick)
}
function tick() {
  drawMeter()
  if (!engine.playing) { if (held.some(value => value > 0.001)) requestAnimationFrame(tick); return }
  if (simple) {
    if (engine.seconds >= toSeconds(heard(), projectEnd(heard()))) { engine.pause(); engine.seek(0); mash.draw(); drawPlay() }
    drawHead()
    requestAnimationFrame(tick)
    return
  }
  view.beat = toBeats(project, engine.seconds)
  if (view.beat >= projectEnd(project)) { engine.pause(); view.beat = projectEnd(project); drawPlay() }
  const x = view.beat * view.zoom - view.x
  if (x > view.width * 0.9 || x < 0) { view.x = Math.max(0, view.beat * view.zoom - view.width * 0.1); layout() }
  drawHead()
  requestAnimationFrame(tick)
}
const onGrid = (beat: number) => view.snap ? Math.round(beat / view.snap) * view.snap : beat
function cut() {
  if (view.range) {
    const { from, to } = view.range, list = targets()
    return change(() => { for (const { track, stem } of list) for (const edge of [from, to]) splitAt(project, track, edge, stem ?? undefined) })
  }
  const track = trackOf() ?? (project.tracks.length === 1 ? project.tracks[0] : undefined), stem = stemOfRow(view.row)
  if (!track) return toast('Click the track you want to split first')
  splitTrack(track, stem, onGrid(view.beat), 'Move the red line over this song to split it')
}
function splitTrack(track: Track, stem: StemKey | null, beat: number, otherwise: string) {
  if (!track.sections.some(section => (!section.part || section.part === stem) && beat > section.start + MIN_BEATS && beat < sectionEnd(project, track, section) - MIN_BEATS)) return toast(otherwise)
  change(() => { const right = splitAt(project, track, beat, stem ?? undefined); if (right) select(view.row.startsWith(track.id) ? view.row : track.id, right.id) })
}
let clipboard: Clipboard | null = null
function copy(): boolean {
  const list = targets()
  if (!list.length) { toast('Click a section first, or Shift + drag across a track to select a range'); return false }
  const board = copyTargets(project, list, view.snap > 0)
  if (!board) { toast('Nothing plays there'); return false }
  clipboard = board
  const names = [...new Set(list.map(({ track, stem }) => stem ? STEM_LABEL[stem] : song(track.songId)?.name ?? 'song'))]
  toast(`Copied ${names.join(', ')}. ` + local('Click where you want it and press Cmd+V.'))
  drawTools()
  return true
}
function cutOut() { if (copy()) remove() }
// A copy goes back to its own song. If that song has no track here any more, the track is made again.
function homeFor(clip: Clipboard['clips'][number]) {
  const wanted = trackOf(), id = clip.track.songId
  const found = (wanted?.songId === id ? wanted : undefined) ?? project.tracks.find(track => track.id === clip.track.id) ?? project.tracks.find(track => track.songId === id)
  if (found) return found
  if (!project.tracks.length) { project.bpm = clip.track.tempo; project.key = songKey(song(id)) }
  const track: Track = { ...structuredClone(clip.track), sections: [] }
  project.tracks.push(track)
  return track
}
function paste(board = clipboard, at = onGrid(view.beat)) {
  if (!board) return toast('Copy something first')
  if (board.clips.some(clip => !song(clip.track.songId))) return toast('This song is no longer in the library')
  change(() => {
    const placed = pasteClips(project, board, at, homeFor)
    for (const { track, stem } of placed) if (stem) track.open = true
    choose(placed)
  })
  loadWaves()
  if (engine.playing) return
  // The red line goes to the end, so pasting again continues from there.
  view.beat = at + board.length
  engine.seek(toSeconds(project, view.beat))
  const x = view.beat * view.zoom - view.x
  if (x > view.width * 0.95) view.x = view.beat * view.zoom - view.width * 0.6
  layout()
}
function remove() {
  const list = targets(), whole = project.tracks.find(track => track.id === view.row)
  if (!list.length && !whole) return
  change(() => {
    if (list.length) removeTargets(project, list)
    else project.tracks = project.tracks.filter(track => track !== whole)
    select(trackOf() ? view.row : project.tracks[0]?.id ?? '')
  })
}
function duplicate() {
  const list = targets()
  if (!list.length) return
  if (list.length === 1 && list[0].section && (list[0].section.part || !list[0].stem)) {
    const { track, section } = list[0]
    return change(() => select(view.row, duplicateSection(project, track, section!, view.snap).id))
  }
  const board = copyTargets(project, list, view.snap > 0)
  if (!board) return toast('Nothing plays there')
  change(() => { const at = onGrid(Math.min(...list.map(item => item.from))) + board.length; const placed = pasteClips(project, board, at, homeFor); choose(placed) })
}

// Small steps for lining songs up by ear. Holding the key is one undo step.
let nudging: string | null = null
function nudge(direction: number, unit: 'ms' | 'beat') {
  const track = trackOf(), chosen = picks().map(item => findSection(project, item.id)!)
  if (view.range) return toast('Click a section to move it')
  if (!track?.sections.length) return
  const moving = chosen.length ? chosen : track.sections.map(section => ({ track, section }))
  const before = state(), moved = shiftMany(project, moving, direction * (unit === 'beat' ? 1 : toBeats(project, 0.01)))
  if (Math.abs(moved) < 1e-9) return toast(direction < 0 && moving.some(item => item.section.start < 1e-6) ? 'This is already at the start of the mix' : 'Another section is in the way')
  if (nudging === null) commit(before)
  else engine.update(heard())
  layout()
  drawTools()
}

/* ---------- popovers ---------- */
type Spot = HTMLElement | DOMRect
function pop(at: Spot, html: string) {
  const box = $('#pop'), from = at instanceof DOMRect ? at : at.getBoundingClientRect()
  box.innerHTML = html
  box.style.display = 'block'
  box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, from.left)) + 'px'
  box.style.top = (from.bottom + box.offsetHeight + 10 > innerHeight ? Math.max(8, from.top - box.offsetHeight - 6) : from.bottom + 6) + 'px'
  return box
}
const closePop = () => { $('#pop').style.display = 'none' }
// What is being saved right now: the id of the mix and how far it is.
let exporting: { id: string, text: string } | null = null
function drawExport() {
  const button = $<HTMLButtonElement>('#export')
  button.disabled = !!exporting || !project.tracks.some(track => track.sections.length)
  button.textContent = exporting ? 'Saving…' : 'Export'
  button.title = exporting?.text ?? 'Save the whole mix as an MP3 or WAV file'
  if (simple) mash.draw()
}
function pickFormat(at: HTMLElement, mix: Project, name: string) {
  const box = pop(at, `<h4>Save as a file</h4><button class="it" data-format="mp3">MP3<span class="k">for phones and sharing</span></button><button class="it" data-format="wav">WAV<span class="k">full quality, a larger file</span></button><p>The loudness is evened out, so the file is as loud as other songs.</p>`)
  box.querySelectorAll<HTMLElement>('[data-format]').forEach(button => { button.onclick = () => { closePop(); void exportAs(mix, name, button.dataset.format as Format) } })
}
async function exportAs(mix: Project, name: string, format: Format) {
  if (exporting) return
  const step = (text: string) => { exporting = { id: mix.id, text }; drawExport() }
  step('Choose a place…')
  try {
    const file = await saveMix(mix, name, format, song, wanted => engine.finished(wanted), step)
    if (file) toast('Saved: ' + file)
  } catch (error) { toast(message(error)) }
  exporting = null
  drawExport()
}
addEventListener('mousedown', event => { if (!(event.target as Element).closest('#pop')) closePop() }, true)
function ask(at: HTMLElement, title: string, value: string, done: (text: string) => void) {
  const box = pop(at, `<h4>${esc(title)}</h4><input type="text" maxlength="200" aria-label="${esc(title)}" value="${esc(value)}"><button class="main">Save</button>`), input = within<HTMLInputElement>(box, 'input')
  const finish = () => { const text = input.value.trim(); if (text) { closePop(); done(text) } }
  input.focus(); input.select()
  input.onkeydown = event => { if (event.key === 'Enter') finish() }
  within(box, '.main').onclick = finish
}
function freeName(wanted: string) {
  const taken = new Set(store.projects.map(item => item.name.toLowerCase()))
  let name = wanted
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = wanted + ' ' + n
  return name
}
const unused = (mix: Project) => !mix.tracks.length && /^New mix( \d+)?$/.test(mix.name)
function newMix() {
  // A new mix that was never used has nothing to keep, so the next one takes its place. One with a name of its own stays.
  if (unused(project)) store.projects = store.projects.filter(item => item !== project)
  const created = newProject(freeName('New mix'))
  store.projects.unshift(created)
  openProject(created)
}
// Names often differ only at the end, so a long one is shortened in the middle.
const longName = (name: string) => name.length > 30 ? `<span class="n">${esc(name.slice(0, -9))}</span><span class="end">${esc(name.slice(-9))}</span>` : `<span class="n">${esc(name)}</span>`
function mixMenu(at: HTMLElement) {
  const others = store.projects.filter(item => item !== project)
  const box = pop(at, `<button class="it" data-do="new">New mix</button><button class="it" data-do="copy">Duplicate this mix</button><button class="it" data-do="name">Rename this mix</button>${others.length ? `<hr><h4>Open another mix</h4><div class="scroll">${others.map(item => `<button class="it" data-open="${item.id}" title="${esc(item.name)}">${longName(item.name)}<span class="k">${item.tracks.length ? item.tracks.length + (item.tracks.length === 1 ? ' track' : ' tracks') : 'empty'}</span></button>`).join('')}</div>` : ''}<hr><button class="it bad" data-do="delete">Delete this mix</button><hr><p style="margin:4px 8px">Saved automatically after every change.</p>`)
  box.querySelectorAll<HTMLElement>('.it').forEach(button => {
    button.onclick = () => {
      closePop()
      const open = store.projects.find(item => item.id === button.dataset.open)
      if (open) return openProject(open)
      if (button.dataset.do === 'new') return newMix()
      if (button.dataset.do === 'name') return ask(at, 'Name of the mix', project.name, name => { project.name = name; queueSave(); draw() })
      if (button.dataset.do === 'delete') {
        const sure = pop(at, `<h4>Delete “${esc(project.name)}”?</h4><p>Only the arrangement is deleted. The songs stay in your library.</p><button class="main">Delete mix</button>`)
        within(sure, '.main').onclick = () => { closePop(); store.projects = store.projects.filter(item => item !== project); if (!store.projects.length) store.projects = [newProject('New mix')]; openProject(store.projects[0]) }
        return
      }
      const created = { ...structuredClone(project), id: newId(), name: freeName(project.name + ' copy') }
      store.projects.unshift(created)
      openProject(created)
    }
  })
}
$('#proj').onclick = event => mixMenu(event.currentTarget as HTMLElement)
$('#new').onclick = newMix
function askTrash(at: HTMLElement, item: LibrarySong) {
  const here = project.tracks.some(track => track.songId === item.id), others = store.projects.filter(entry => entry !== project && entry.tracks.some(track => track.songId === item.id))
  const box = pop(at, `<h4>Move “${esc(item.name)}” ${local('to the Trash')}?</h4><p>${local('The separated stems go to the Trash')}, so you can still get them back. Your original song file is not touched.${here ? ' Its tracks are removed from this mix.' : ''}${others.length ? ` It is also used in ${others.map(entry => '“' + esc(entry.name) + '”').join(', ')}.` : ''}</p><button class="main">${local('Move to Trash')}</button>`)
  within(box, '.main').onclick = async () => {
    closePop()
    try {
      await trashSong(item.id)
      library = await loadLibrary()
      waves.delete(item.id)
      if (here) change(() => { project.tracks = project.tracks.filter(track => track.songId !== item.id); select(project.tracks[0]?.id ?? '') })
      else draw()
      toast(item.name + local(' is in the Trash'))
    } catch (error) { toast(message(error)) }
  }
}
function setTempo(bpm: number) {
  if (!(bpm >= 40 && bpm <= 250)) return toast('Enter a tempo between 40 and 250')
  change(() => setMixTempo(project, bpm))
}
const stepTempo = (direction: number, small: boolean) => {
  const size = small ? 0.1 : 1, now = mixBpm(project) / size
  setTempo(Number(((direction > 0 ? Math.floor(now + 1e-3) + 1 : Math.ceil(now - 1e-3) - 1) * size).toFixed(1)))
}
$('#slower').onclick = event => stepTempo(-1, event.shiftKey)
$('#faster').onclick = event => stepTempo(1, event.shiftKey)
$('#bpm').onclick = event => {
  const used = [...new Set(project.tracks.map(track => track.songId))].map(id => ({ item: song(id), grid: songGrid(song(id)) })).filter(entry => entry.item && entry.grid)
  const box = pop(event.currentTarget as HTMLElement, `<h4>Tempo of the mix</h4><div class="f"><span>Enter BPM</span><input type="number" step="0.1" min="40" max="250" aria-label="Mix BPM" value="${mixBpm(project).toFixed(1)}"></div><button class="main">Set tempo</button><hr>${used.map(({ item, grid }) => `<button class="it" data-bpm="${grid!.bpm}">Same as ${esc(item!.name.slice(0, 24))}<span class="k num">${grid!.bpm.toFixed(1)}</span></button>`).join('')}`)
  const input = within<HTMLInputElement>(box, 'input'), shown = input.value, apply = () => { closePop(); if (input.value !== shown) setTempo(Number(input.value)) }
  input.focus(); input.select()
  input.onkeydown = key => { if (key.key === 'Enter') apply() }
  within(box, '.main').onclick = apply
  box.querySelectorAll<HTMLElement>('[data-bpm]').forEach(button => { button.onclick = () => { closePop(); setTempo(Number(button.dataset.bpm)) } })
}
function pickKey(at: HTMLElement, title: string, current: string | null, text: string, extra: string, done: (key: string | null) => void) {
  const box = pop(at, `<h4>${esc(title)}</h4><div class="keys">${KEYS.map(({ key, name }) => `<button data-key="${key}" class="${current === key ? 'on' : ''}">${name}</button>`).join('')}</div><p>${text}</p>${extra}`)
  box.querySelectorAll<HTMLElement>('[data-key]').forEach(button => { button.onclick = () => { closePop(); done(button.dataset.key || null) } })
}
function pickSongKey(at: HTMLElement, item: LibrarySong) {
  const current = songKey(item), found = measuredKeys(item), typed = item.analysis?.manualKey !== undefined
  pickKey(at, 'Real key of ' + item.name, current, `Choose the key the song is really in. This does not change its sound.${found.length > 1 ? (unsureKey(item) ? ' The program is not sure. It heard ' : ' The program heard ') + keyName(found[0]) + ', then ' + found.slice(1).map(keyName).join(', ') + '.' : ''}`,
    typed && found.length ? `<button class="it" data-key="">Use the measured key<span class="k">${keyName(found[0])}</span></button>` : '', async key => {
      try {
        await correctKey(item.id, key && keyLabel(key))
        library = await loadLibrary()
        for (const entry of store.projects) if (entry !== project) followKey(entry, song, item.id, current)
        change(() => followKey(project, song, item.id, current))
        queueSave()
        // The shift of this song can change even when the mix itself does not.
        engine.update(heard())
        draw()
        toast(`${item.name} is now in ${keyName(songKey(song(item.id)) ?? '')}`)
      } catch (error) { toast(message(error)) }
    })
}
$('#key').onclick = event => {
  pickKey(event.currentTarget as HTMLElement, 'Key of the mix', project.key, 'Songs with Match key on shift by the smallest step that fits.', '', key => change(() => { project.key = key }))
}
function songMenu(at: HTMLElement, item: LibrarySong) {
  const detected = measureGrid(item)?.bpm, manual = item.analysis?.manualBpm, grid = songGrid(item)
  const box = pop(at, `<h4>${esc(item.name)}</h4><p>${manual !== undefined ? `You entered ${manual} BPM. ${detected ? `The program measured ${detected.toFixed(1)}.` : ''}` : detected ? `The program measured ${detected.toFixed(1)} BPM.` : 'The program could not find the tempo.'} Enter the REAL tempo of this song only if that is wrong. This does not speed the song up or slow it down.</p>
    <div class="f"><span>Real song BPM</span><span class="step"><button data-x="0.5" title="Half">÷2</button><input type="number" step="0.1" min="20" max="400" value="${grid ? grid.bpm.toFixed(1) : ''}" aria-label="Real song BPM"><button data-x="2" title="Double">×2</button></span></div>
    <button class="main">Save BPM</button>${manual !== undefined && detected ? `<button class="it" data-do="detected" style="margin-top:6px">Use the measured tempo<span class="k num">${detected.toFixed(1)}</span></button>` : ''}<hr><button class="it" data-do="key">Fix the song key<span class="k">${songKey(item) ? keyName(songKey(item)!) : 'unknown'}</span></button><button class="it" data-do="name">Rename song</button><button class="it" data-do="artist">Change artist</button><button class="it" data-do="again">Find tempo and key again</button><hr><button class="it bad" data-do="trash">${local('Move to Trash…')}</button>`)
  const input = within<HTMLInputElement>(box, 'input')
  const save = async (value: number | null) => {
    closePop()
    try {
      await correctBpm(item.id, value)
      library = await loadLibrary()
      change(() => refreshTracks(project, song))
    } catch (error) { toast(message(error)) }
  }
  box.querySelectorAll<HTMLElement>('[data-x]').forEach(button => { button.onclick = () => { input.value = (Number(input.value) * Number(button.dataset.x)).toFixed(1) } })
  const shown = input.value
  const submit = () => { if (input.value === shown) return closePop(); const value = Number(input.value); if (value >= 20 && value <= 400) void save(value); else toast('Enter a tempo between 20 and 400') }
  within(box, '.main').onclick = submit
  input.onkeydown = event => { if (event.key === 'Enter') submit() }
  box.querySelectorAll<HTMLElement>('.it').forEach(button => {
    button.onclick = () => {
      if (button.dataset.do === 'detected') return void save(null)
      if (button.dataset.do === 'again') { closePop(); return void analyze(item) }
      if (button.dataset.do === 'trash') return askTrash(at, item)
      if (button.dataset.do === 'key') return pickSongKey(at, item)
      const artist = button.dataset.do === 'artist'
      ask(at, artist ? 'Artist' : 'Song name', artist ? item.artist ?? '' : item.name, async text => {
        try { await renameSong(item.id, artist ? item.name : text, artist ? text : item.artist ?? ''); library = await loadLibrary(); draw() } catch (error) { toast(message(error)) }
      })
    }
  })
}

/* ---------- start screen ---------- */
// Shown once, when the program opens. Esc or a click beside the two buttons goes to where the user was.
let greeting = true
document.body.classList.add('greet')
$('#app').inert = true
function enter(next?: boolean) {
  if (!greeting) return
  greeting = false
  $('#app').inert = false
  document.body.classList.remove('greet')
  $('#start').remove()
  if (next !== undefined && next !== simple) { showScreen(next); queueSave() }
}
$('#start').onclick = event => { if (event.target === event.currentTarget) enter() }
document.querySelectorAll<HTMLElement>('#start button').forEach(button => { button.onclick = () => enter(button.dataset.v === 'mash') })

/* ---------- input ---------- */
let dragged: string | null = null
const dropBeat = (beat: number) => Math.max(0, view.snap ? Math.round(beat / BAR) * BAR : beat)
const rows = $('#rows')
rows.addEventListener('dragover', event => {
  const item = dragged && song(dragged)
  if (!item) return
  event.preventDefault()
  const box = rows.getBoundingClientRect(), side = $('#rule').offsetLeft - rows.offsetLeft, at = project.tracks.length ? dropBeat((event.clientX - box.left - side + view.x) / view.zoom) : 0
  const row = (event.target as Element).closest<HTMLElement>('.songrow'), track = project.tracks.find(entry => entry.id === row?.dataset.track && entry.songId === item.id), target = track ? row! : $('#empty'), ghost = $('#ghost')
  ghost.style.cssText = `display:block;top:${target.offsetTop + 4}px;height:${target.offsetHeight - 8}px;left:${side + at * view.zoom - view.x}px;width:${toBeats(project, (item.duration ?? 0) / (songGrid(item) ? tempoRatio(songGrid(item)!.bpm, mixBpm(project)) : 1)) * view.zoom}px`
  ghost.dataset.at = String(at)
  ghost.dataset.track = track?.id ?? ''
})
rows.addEventListener('drop', event => {
  const item = dragged && song(dragged), ghost = $('#ghost')
  if (!item) return
  event.preventDefault()
  const at = Number(ghost.dataset.at), track = project.tracks.find(entry => entry.id === ghost.dataset.track)
  dragged = null
  place(item, at, track)
})
addEventListener('dragover', event => { event.preventDefault(); if (!dragged && event.dataTransfer?.types.includes('Files')) $('#over').classList.add('on') })
addEventListener('dragleave', event => { if (!event.relatedTarget) $('#over').classList.remove('on') })
addEventListener('drop', event => { event.preventDefault(); $('#over').classList.remove('on'); if (event.dataTransfer?.files.length) { enter(); addFiles(event.dataTransfer.files) } })
$('#drop').onclick = () => $('#file').click()
$<HTMLInputElement>('#file').accept = SONG_EXTENSIONS.map(extension => '.' + extension).join(',')
$('#file').onchange = event => { const input = event.currentTarget as HTMLInputElement; addFiles([...input.files ?? []]); input.value = '' }
$<HTMLInputElement>('#q').oninput = event => { view.query = (event.currentTarget as HTMLInputElement).value; drawList() }
$('#play').onclick = () => void togglePlay()
$('#home').onclick = () => { engine.seek(0); if (simple) return drawHead(); view.beat = 0; view.x = 0; layout() }
document.querySelectorAll<HTMLElement>('#screen button').forEach(button => { button.onclick = () => { if ((button.dataset.v === 'mash') === simple) return; showScreen(!simple); queueSave() } })
$('#export').onclick = event => pickFormat(event.currentTarget as HTMLElement, project, project.name)
$('#undo').onclick = () => travel(undo, redo)
$('#redo').onclick = () => travel(redo, undo)
$('#cut').onclick = cut
$('#dup').onclick = duplicate
$('#copy').onclick = () => void copy()
$('#paste').onclick = () => paste()
$('#del').onclick = remove
$('#fit').onclick = fit
document.querySelectorAll<HTMLElement>('#snap button').forEach(button => { button.onclick = () => { view.snap = store.snap = Number(button.dataset.v); queueSave(); drawTools() } })
$<HTMLInputElement>('#zoom').oninput = event => zoomTo(smallest() * (60 / smallest()) ** (Number((event.currentTarget as HTMLInputElement).value) / 100))
$('#tl').addEventListener('wheel', event => {
  if (event.ctrlKey || event.metaKey) { event.preventDefault(); zoomTo(view.zoom * Math.exp(-event.deltaY * 0.01), event.clientX - $('#rule').getBoundingClientRect().left) }
  else if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey) { event.preventDefault(); view.x += event.deltaX || event.deltaY; view.fit = false; layout() }
}, { passive: false })
$('#rule').onmousedown = event => {
  seek(event)
  const stop = () => { removeEventListener('mousemove', seek); removeEventListener('mouseup', stop) }
  addEventListener('mousemove', seek)
  addEventListener('mouseup', stop)
}
addEventListener('keydown', event => {
  if (greeting) { if (event.key === 'Escape') enter(); return }
  if ((event.target as Element).matches('input:not([type=range])')) { if (event.key === 'Escape') closePop(); return }
  const key = event.key.toLowerCase(), command = event.metaKey || event.ctrlKey
  if (simple) {
    if (key === ' ' && !command && !event.altKey) { event.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); if (!event.repeat) void togglePlay() }
    else if (key === 'home') $('#home').click()
    else if (key === 'escape') closePop()
    return
  }
  if (command && key === 'z') { event.preventDefault(); runEdit(event.shiftKey ? 'redo' : 'undo'); return }
  if (command && !event.shiftKey && (key === 'c' || key === 'x' || key === 'v')) {
    event.preventDefault()
    runEdit(key === 'c' ? 'copy' : key === 'x' ? 'cut' : 'paste')
    return
  }
  if (command || event.altKey) return
  if (key === ' ') { event.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); if (!event.repeat) void togglePlay() }
  else if (key === 's') cut()
  else if (key === 'd') duplicate()
  else if (key === 'delete' || key === 'backspace') remove()
  else if ((key === 'arrowleft' || key === 'arrowright') && !(event.target as Element).matches('input')) {
    event.preventDefault()
    nudging ??= state()
    nudge(key === 'arrowleft' ? -1 : 1, event.shiftKey ? 'beat' : 'ms')
  }
  else if (key === 'home') $('#home').click()
  else if (key === 'escape') closePop()
})
const edits = { copy: () => void copy(), cut: cutOut, paste: () => paste(), undo: () => travel(undo, redo), redo: () => travel(redo, undo) }
let typed = -1000
function runEdit(name: keyof typeof edits) {
  typed = performance.now()
  edits[name]()
}
// The Edit menu of the app calls this. False means a text field is in use and the usual command should run.
;(window as unknown as { studioEdit: (name: keyof typeof edits) => boolean }).studioEdit = name => {
  if (document.activeElement?.matches('input:not([type=range])')) return false
  if (simple || greeting) return true
  // A shortcut can arrive both from the keyboard and from the menu. It runs once.
  if (performance.now() - typed > 100) edits[name]()
  return true
}
const settle = () => { if (nudging === null) return; const before = nudging; nudging = null; if (commit(before)) { drawTools(); drawMix() } }
addEventListener('keyup', event => { if (event.key.startsWith('Arrow')) settle() })
addEventListener('blur', settle)
addEventListener('resize', () => { if (simple) mash.head(); else layout() })

/* ---------- start ---------- */
async function start() {
  const saved = await loadProjects()
  if (saved) { store = saved; project = store.projects.find(item => item.id === store.active) ?? store.projects[0] }
  else store.projects = [project]
  store.active = project.id
  if (store.snap !== undefined && [0, 1, BAR].includes(store.snap)) view.snap = store.snap
  select(project.tracks[0]?.id ?? '')
  await refresh()
  if (!dirty && !saving) drawSaved(saved ? 'Saved' : '')
  // A new user starts with the simple screen. Whoever has a mix finds it as it was left.
  showScreen(store.screen ? store.screen === 'mash' : !project.tracks.length)
  document.querySelectorAll<HTMLButtonElement>('#screen button,#start button').forEach(button => { button.disabled = false })
  const line = document.querySelector('#start [data-v=edit] span')
  if (line) line.textContent = project.tracks.length ? 'Continue: ' + project.name : 'Put songs together by hand'
  engine.update(heard())
}
const mash = mashScreen($('#mash'), {
  song, library: () => library, store: () => store, keep: queueSave, draw, toast, pop, closePop, dragged: () => dragged, doubtful,
  save: (version, name, at) => pickFormat(at, version, name), saving: () => exporting,
  waiting: id => analyzing.get(id) ?? (listening.has(id) ? 'Finding the parts of the song' : ''),
  play: restart => { if (restart) engine.seek(0); if (!engine.playing) void togglePlay() }, stop: () => { if (engine.playing) engine.pause() }, playing: () => engine.playing, preparing: () => starting,
  seek: seconds => { engine.seek(seconds); drawHead() }, update: () => engine.update(heard()),
  useMeasured: async id => { try { await correctBpm(id, null); library = await loadLibrary(); followLibrary(); draw() } catch (error) { toast(message(error)) } },
  edit: (version, name) => {
    // A copy of this version that was opened before and never changed is opened again instead of making another one.
    const content = (mix: Project) => JSON.stringify([mix.bpm, mix.key, mix.tracks]), same = store.projects.find(item => item.name.startsWith(name.slice(0, 200)) && content(item) === content(version))
    const copy = same ?? { ...structuredClone(version), id: newId(), name: freeName(name.slice(0, 200)) }
    if (!same) store.projects.unshift(copy)
    simple = false
    openProject(copy)
    showScreen(false)
  },
})
mash.follow(() => engine.seconds)
draw()
start().catch(error => { enter(); drawSaved('Not opened', true); $('#rows').prepend(make(`<div id="welcome"><b>The studio could not open</b>${esc(message(error))}</div>`)) })
