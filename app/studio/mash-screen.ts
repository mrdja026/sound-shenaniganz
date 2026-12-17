import { loadNotes, type Store } from './api'
import { canPlay, canSing, makeMashup, type Mashup, type Notes } from './mashup'
import { keyName, measureGrid, projectEnd, sectionEnd, songGrid, songKey, songParts, speed, toBeats, toSeconds, PART_LABEL, type LibrarySong, type Project } from './model'

// The simple screen: whose singing, whose music, and three finished versions to choose from.

type Host = {
  song: (id: string) => LibrarySong | undefined, library: () => LibrarySong[], store: () => Store, keep: () => void, draw: () => void, toast: (text: string) => void
  // '' when the program knows everything it needs about a song, otherwise what it is still doing.
  waiting: (id: string) => string, pop: (at: HTMLElement, html: string) => HTMLElement, closePop: () => void, dragged: () => string | null
  play: (restart: boolean) => void, stop: () => void, playing: () => boolean, preparing: () => boolean, seek: (seconds: number) => void, update: () => void
  edit: (project: Project, name: string) => void, save: (project: Project, name: string, at: HTMLElement) => void, saving: () => { id: string, text: string } | null, doubtful: (song: LibrarySong | undefined) => { typed: number, found: number } | null, useMeasured: (id: string) => Promise<void>
}
type Role = 'vocals' | 'music'
// seen: what was known about both songs when the mashup was made.
export type SavedMashup = Mashup & { active: string, level: number, timing: number, seen: string }

const make = (html: string) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement }
const esc = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
const signed = (value: number) => value > 0 ? '+' + value : value < 0 ? '−' + Math.abs(value) : '0'

export function mashScreen(root: HTMLElement, host: Host) {
  const chosen: Record<Role, string | null> = { vocals: null, music: null }, notes = new Map<string, Promise<Notes>>()
  let working = false, problem = ''
  const made = () => { const item = host.store().mashup; return item && item.vocals === chosen.vocals && item.music === chosen.music && host.song(item.vocals) && host.song(item.music) ? item : undefined }
  const current = () => { const item = made(); return item && (item.versions.find(version => version.id === item.active) ?? item.versions[0]) }
  const facts = (...songs: LibrarySong[]) => songs.map(item => { const grid = songGrid(item); return [item.fingerprint, grid?.bpm.toFixed(2), grid?.downbeat.toFixed(2), songKey(item), songParts(item).map(part => part.kind + part.start.toFixed(1)).join()].join(' ') }).join(' | ')
  const listen = (item: LibrarySong) => {
    const key = item.id + item.fingerprint
    if (!notes.has(key)) { const work = loadNotes(item.id); notes.set(key, work); work.catch(() => notes.delete(key)) }
    return notes.get(key)!
  }

  function open() {
    const last = host.store().mashup
    if (last && !chosen.vocals && !chosen.music && host.song(last.vocals) && host.song(last.music)) Object.assign(chosen, { vocals: last.vocals, music: last.music })
  }
  function choose(role: Role, id: string | null) {
    const other = role === 'vocals' ? 'music' : 'vocals', before = chosen[role]
    if (id && chosen[other] === id) chosen[other] = before
    chosen[role] = id
    problem = ''
    host.stop()
    host.update()
    host.draw()
  }
  function swap() {
    Object.assign(chosen, { vocals: chosen.music, music: chosen.vocals })
    problem = ''
    host.stop()
    host.update()
    host.draw()
  }
  async function start() {
    const vocals = host.song(chosen.vocals ?? ''), music = host.song(chosen.music ?? '')
    if (!vocals || !music || working) return
    working = true
    problem = ''
    host.stop()
    draw()
    try {
      const [voice, under] = await Promise.all([listen(vocals), listen(music)])
      await new Promise(done => setTimeout(done, 30)) // lets the screen show that it is working
      const length = (item: LibrarySong, heard: Notes) => item.duration ?? heard.data.length / 40 / heard.rate
      const result = makeMashup(vocals, music, { vocals: voice, music: under }, { vocals: length(vocals, voice), music: length(music, under) })
      host.store().mashup = { ...result, active: result.versions[0].id, level: 0, timing: 0, seen: facts(vocals, music) }
      host.keep()
    } catch (error) { problem = error instanceof Error ? error.message : String(error) }
    working = false
    host.update()
    host.draw()
  }
  function pickVersion(id: string, play: boolean) {
    const item = made()!, same = item.active === id
    if (same && host.playing()) { if (play) host.stop(); return draw() }
    if (!same) { host.stop(); item.active = id; host.keep(); host.seek(0) }
    host.update()
    if (play) host.play(!same)
    host.draw()
  }
  // One setting for all three versions, so they stay easy to compare.
  function setLevel(level: number) {
    const item = made()
    if (!item) return
    const change = 10 ** ((level - item.level) / 20)
    for (const { project } of item.versions) project.tracks[1].volume = Math.min(2, project.tracks[1].volume * change)
    item.level = level
    host.keep()
    host.update()
  }
  function move(milliseconds: number) {
    const item = made()
    if (!item || Math.abs(item.timing + milliseconds) > 2500) return
    for (const { project } of item.versions) {
      const beats = toBeats(project, milliseconds / 1000), voice = project.tracks[1]
      if (voice.sections.some(section => section.start + beats < 0)) return host.toast('The voice cannot start before the music.')
    }
    for (const { project } of item.versions) for (const section of project.tracks[1].sections) section.start += toBeats(project, milliseconds / 1000)
    item.timing = Math.round((item.timing + milliseconds) * 10) / 10
    host.keep()
    host.update()
    draw()
  }

  const line = (item: LibrarySong) => { const grid = songGrid(item), key = songKey(item); return [grid && grid.bpm.toFixed(1) + ' BPM', key && keyName(key)].filter(Boolean).join(' · ') }
  function pickSong(role: Role, at: HTMLElement) {
    const list = host.library().filter(role === 'vocals' ? canSing : canPlay)
    const box = host.pop(at, `<h4>${role === 'vocals' ? 'Whose vocals?' : 'Whose music?'}</h4>${list.length ? `<div class="scroll">${list.map(item => `<button class="it" data-id="${item.id}"><span class="n">${esc(item.name)}</span><span class="k">${esc(line(item))}</span></button>`).join('')}</div>` : '<p>Add a song first. Use “+ Add songs” on the left.</p>'}`)
    box.querySelectorAll<HTMLElement>('[data-id]').forEach(button => { button.onclick = () => { host.closePop(); choose(role, button.dataset.id!) } })
  }
  function slot(role: Role) {
    const item = host.song(chosen[role] ?? ''), waiting = item && host.waiting(item.id), doubt = host.doubtful(item)
    const box = make(`<div class="slot ${item ? 'full' : ''} ${role}" data-role="${role}"><label>${role === 'vocals' ? 'Vocals from' : 'Music from'}</label><button class="name" title="Choose a song">${item ? `<b>${esc(item.name)}</b><span class="num">${waiting ? esc(waiting) + '…' : esc([item.artist, line(item)].filter(Boolean).join(' · '))}</span>` : '<b>Choose a song</b><span>or drop it here from the list</span>'}</button>
      ${doubt ? `<p class="warn">The typed tempo ${doubt.typed} does not match the recording. <button class="fix">Use ${doubt.found.toFixed(1)}</button></p>` : ''}</div>`)
    const name = box.querySelector<HTMLElement>('.name')!
    name.onclick = () => pickSong(role, name)
    box.querySelector<HTMLElement>('.fix')?.addEventListener('click', () => void host.useMeasured(item!.id))
    box.ondragover = event => { if (host.dragged()) { event.preventDefault(); event.stopPropagation(); box.classList.add('over') } }
    box.ondragleave = () => box.classList.remove('over')
    box.ondrop = event => {
      const id = host.dragged()
      if (!id) return
      event.preventDefault()
      event.stopPropagation()
      const song = host.song(id)
      if (!(role === 'vocals' ? canSing : canPlay)(song)) return host.toast(role === 'vocals' ? 'This song has no vocals.' : 'This song has no music without vocals.')
      choose(role, id)
    }
    return box
  }
  // Two lines: the parts of the music, and over them the parts of the singing.
  function map(project: Project) {
    const end = projectEnd(project), strips = [1, 0].map(index => {
      const track = project.tracks[index], song = host.song(track.songId), rate = speed(project, track)
      const pieces = track.sections.flatMap(section => {
        const parts = songParts(song).filter(part => part.end > section.a + 1 && part.start < section.b - 1)
        return (parts.length ? parts : [{ kind: 'inst' as const, start: section.a, end: section.b }]).map(part => {
          const from = section.start + toBeats(project, (Math.max(part.start, section.a) - section.a) / rate), to = Math.min(sectionEnd(project, track, section), section.start + toBeats(project, (Math.min(part.end, section.b) - section.a) / rate))
          return `<i class="k-${part.kind}" style="left:${from / end * 100}%;width:${(to - from) / end * 100}%" data-short="${PART_LABEL[part.kind][0]}" title="${index ? 'Vocals' : 'Music'}: ${PART_LABEL[part.kind]}"><span>${PART_LABEL[part.kind]}</span></i>`
        })
      })
      return `<div class="strip"><span>${index ? 'Vocals' : 'Music'}</span><div>${pieces.join('')}</div></div>`
    })
    return `<div class="map">${strips.join('')}<u></u></div>`
  }
  function draw() {
    const item = made(), vocals = host.song(chosen.vocals ?? ''), music = host.song(chosen.music ?? ''), both = vocals && music, active = current(), changed = item && both && item.seen !== facts(vocals, music)
    const waiting = [vocals, music].map(song => song && host.waiting(song.id)).find(Boolean), doubt = [vocals, music].some(song => host.doubtful(song)), unknown = [vocals, music].find(song => song && !host.waiting(song.id) && !measureGrid(song) && !songGrid(song))
    const button = working ? 'Making three versions…' : waiting ? 'Getting the songs ready…' : item ? 'Make it again' : 'Make mashup'
    root.replaceChildren(make('<header><h1>Make a mashup</h1><p>Choose whose singing and whose music. The program matches the tempo, the key and the parts.</p></header>'))
    const pair = make('<div class="pair"></div>'), turn = make('<button class="turn" title="Swap the two songs" aria-label="Swap the two songs">⇄</button>') as HTMLButtonElement
    turn.disabled = !chosen.vocals && !chosen.music
    turn.onclick = swap
    pair.append(slot('vocals'), turn, slot('music'))
    const go = make(`<button class="go" ${!both || working || waiting || doubt || unknown ? 'disabled' : ''}>${button}</button>`)
    go.onclick = () => void start()
    root.append(pair)
    // The same songs give the same mashup, so the button comes back only when something about them has changed.
    if (!item || changed || working) root.append(go)
    const notes = [problem, changed && !waiting ? 'The tempo, key or parts of a song have changed since this mashup was made.' : '', unknown ? `The tempo of ${unknown.name} is unknown. Set it with ••• on the song.` : '', doubt && both ? 'Fix the tempo above first, or the songs would drift apart.' : '', ...item?.warnings ?? []].filter(Boolean)
    if (notes.length) root.append(make(`<div class="notes" role="status">${notes.map(text => `<p>${esc(text)}</p>`).join('')}</div>`))
    if (!item || !active) return
    const change = item.versions[0].project, [under, over] = change.tracks, percent = (track: typeof under) => { const value = (speed(change, track) - 1) * 100; return (value >= 0 ? '+' : '−') + Math.abs(value).toFixed(1) + ' %' }
    root.append(make(`<p class="facts num"><b class="${item.fit}">${{ good: 'Good match', fair: 'Fair match', poor: 'Hard match' }[item.fit]}</b>${item.bpm} BPM${change.key ? ' · ' + keyName(change.key) : ''} · vocals ${percent(over)}${over.semitones ? ', ' + signed(over.semitones) + ' semitones' : ''} · music ${percent(under)}${under.semitones ? ', ' + signed(under.semitones) + ' semitones' : ''}</p>`))
    const list = make('<div class="versions"></div>')
    for (const version of item.versions) {
      const on = version.id === active.id, playing = on && host.playing(), wait = on && host.preparing()
      const busy = host.saving(), saving = busy?.id === version.project.id
      const card = make(`<div class="version ${on ? 'on' : ''}" data-id="${version.id}"><button class="listen ${playing ? 'playing' : ''}" aria-label="${playing ? 'Pause' : 'Play'} ${esc(version.name)}">${playing ? '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M3 2h3.6v12H3zM9.4 2H13v12H9.4z"/></svg>' : '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M3 1.5v13l11-6.5z"/></svg>'}</button>
        <div class="what"><b>${esc(version.name)}<span class="num">${clock(toSeconds(version.project, projectEnd(version.project)))}</span></b><span>${saving ? `<em>${esc(busy!.text)}</em>` : wait ? 'Preparing the sound. The first time takes a little longer…' : esc(version.about)}</span></div>${map(version.project)}<div class="last"><button class="save" ${busy ? 'disabled' : ''} title="Save this version as an MP3 or WAV file">Export</button><button class="change" title="Change this version by hand. The mashup here stays as it is.">Open in editor</button></div></div>`)
      card.querySelector<HTMLElement>('.listen')!.onclick = () => pickVersion(version.id, true)
      card.querySelector<HTMLElement>('.change')!.onclick = () => host.edit(version.project, `${vocals!.name} × ${music!.name}`)
      const save = card.querySelector<HTMLElement>('.save')!, name = `${vocals!.name} × ${music!.name}`
      save.onclick = () => host.save(version.project, version === item.versions[0] ? name : `${name} (${version.name})`, save)
      const chart = card.querySelector<HTMLElement>('.map')!
      chart.onclick = event => { const box = chart.querySelector('.strip div')!.getBoundingClientRect(), part = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)); if (!on) pickVersion(version.id, false); host.seek(part * toSeconds(version.project, projectEnd(version.project))); head() }
      list.append(card)
    }
    const timing = item.timing ? `${signed(item.timing)} ms` : 'as made'
    const tune = make(`<div class="tune"><div><label for="voice">Vocal volume</label><div class="step"><span>Softer</span><input type="range" id="voice" min="-9" max="3" step="0.5" value="${item.level}" aria-label="Vocal volume"><span>Louder</span><b class="num" id="voicedb">${item.level ? signed(item.level) + ' dB' : '0 dB'}</b></div></div>
      <div><label>Vocal timing</label><div class="step"><button data-ms="beat-">1 beat earlier</button><button data-ms="-10" title="10 milliseconds">A bit earlier</button><b class="num">${timing}</b><button data-ms="10" title="10 milliseconds">A bit later</button><button data-ms="beat+">1 beat later</button></div></div></div>`)
    const slider = tune.querySelector('input')!
    slider.oninput = () => { setLevel(Number(slider.value)); tune.querySelector('#voicedb')!.textContent = (Number(slider.value) ? signed(Number(slider.value)) : '0') + ' dB' }
    slider.ondblclick = () => { setLevel(0); draw() }
    tune.querySelectorAll<HTMLElement>('[data-ms]').forEach(step => { step.onclick = () => move(step.dataset.ms === 'beat-' ? -60000 / item.bpm : step.dataset.ms === 'beat+' ? 60000 / item.bpm : Number(step.dataset.ms)) })
    root.append(list, tune)
    head()
  }
  let position = () => 0
  function head() {
    const active = current(), card = active && root.querySelector<HTMLElement>(`.version[data-id="${active.id}"]`), line = card?.querySelector<HTMLElement>('.map u'), area = card?.querySelector<HTMLElement>('.strip div')
    if (!active || !line || !area) return
    line.style.display = 'block'
    line.style.left = area.offsetLeft + Math.min(1, position() / toSeconds(active.project, projectEnd(active.project))) * area.offsetWidth + 'px'
  }
  return { open, draw, head, choose, project: () => current()?.project, roleOf: (id: string) => (['vocals', 'music'] as Role[]).filter(role => chosen[role] === id), follow: (read: () => number) => { position = read } }
}
