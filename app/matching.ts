import { effectiveKey, type KeyInfo } from './analysis'
import type { KeyMatchScope, Stem, Song } from './Mixer'
import { level } from './transport'

const TONICS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const MAJOR_CAMELOT: Record<number, number> = {
  0: 8, 7: 9, 2: 10, 9: 11, 4: 12, 11: 1, 6: 2, 1: 3, 8: 4, 3: 5, 10: 6, 5: 7,
}

export type KeyMatchOption = {
  id: string
  ownerSongId: string
  ownerSongName: string
  targetSongId: string
  targetSongName: string
  scope: KeyMatchScope
  semitones: number
  targetKey: KeyInfo
  affectedStemIds: string[]
  affectedStemNames: string[]
  warnings: string[]
  label: string
  recommended: boolean
}
export type KeyMatchPlan = Pick<KeyMatchOption,
  'ownerSongId' | 'targetSongId' | 'scope' | 'semitones' | 'targetKey'>
export type KeyMatchRecommendation = {
  kind: 'unavailable' | 'compatible' | 'options' | 'beyond-limit'
  compatible: boolean
  options: KeyMatchOption[]
  recommended: KeyMatchOption | null
  summary: string
  nearestSemitones: number | null
}

function tonicIndex(key: KeyInfo) {
  return TONICS.indexOf(key.tonic)
}

function camelot(tonicIndex: number, mode: string) {
  const major = mode === 'major' ? tonicIndex : (tonicIndex + 3) % 12
  return String(MAJOR_CAMELOT[major]) + (mode === 'major' ? 'B' : 'A')
}

export function shiftKey(key: KeyInfo, semitones: number): KeyInfo {
  const index = ((tonicIndex(key) + semitones) % 12 + 12) % 12
  const tonic = TONICS[index]
  return {
    tonic, mode: key.mode, label: tonic + ' ' + key.mode,
    camelot: camelot(index, key.mode), confidence: key.confidence,
  }
}

export function keysCompatible(a: KeyInfo, b: KeyInfo) {
  const ai = tonicIndex(a)
  const bi = tonicIndex(b)
  if (a.mode === b.mode) {
    const difference = ((ai - bi) % 12 + 12) % 12
    return difference === 0 || difference === 5 || difference === 7
  }
  const major = a.mode === 'major' ? a : b
  const minor = a.mode === 'minor' ? a : b
  return ((tonicIndex(minor) - tonicIndex(major)) % 12 + 12) % 12 === 9
}

export function findKeyShift(source: KeyInfo, target: KeyInfo): number | null {
  if (keysCompatible(source, target)) return 0
  for (let distance = 1; distance <= 3; distance++) {
    for (const sign of [1, -1]) {
      const semitones = sign * distance
      if (keysCompatible(shiftKey(source, semitones), target)) return semitones
    }
  }
  return null
}

export function nearestKeyShift(source: KeyInfo, target: KeyInfo) {
  for (let distance = 1; distance <= 12; distance++) {
    for (const sign of [1, -1]) {
      const semitones = sign * distance
      if (keysCompatible(shiftKey(source, semitones), target)) return semitones
    }
  }
  return 0
}

export function semitoneLabel(semitones: number) {
  return (semitones > 0 ? '+' : '') + semitones + ' st'
}

export function scopeLabel(scope: KeyMatchScope) {
  return scope === 'vocals-only' ? 'Vocals only' : 'whole song except Drums'
}

export function stemAffectedByKeyScope(stem: Stem, scope: KeyMatchScope) {
  const sound = stem.sound.toLowerCase()
  if (sound === 'drums') return false
  if (scope === 'vocals-only') return sound === 'vocals'
  return true
}

export function effectiveReferenceKey(reference: Song): KeyInfo | null {
  const base = effectiveKey(reference.analysis)
  if (!base) return null
  const match = reference.keyMatch
  if (match?.status === 'applied' && match.scope === 'whole-song-except-drums') {
    return shiftKey(base, match.semitones)
  }
  return base
}

export function keyScopeWarnings(stems: Stem[], owner: Song, scope: KeyMatchScope) {
  if (scope !== 'vocals-only') return []
  const soloing = stems.some(stem => stem.solo)
  const ownerStems = stems.filter(stem => stem.song.id === owner.id)
  const audibleInstrumentals = ownerStems.filter(stem => {
    const sound = stem.sound.toLowerCase()
    return sound !== 'drums' && sound !== 'vocals' && level(stem, soloing) > 0
  })
  return audibleInstrumentals.length
    ? [`Pitched instrumentals from ${owner.name} remain in the original key and may clash.`]
    : []
}

function makeOption(stems: Stem[], owner: Song, targetSong: Song, scope: KeyMatchScope,
  semitones: number, targetKey: KeyInfo): KeyMatchOption | null {
  const affected = stems.filter(stem => stem.song.id === owner.id &&
    stemAffectedByKeyScope(stem, scope))
  if (!affected.length) return null
  return {
    id: [owner.id, targetSong.id, scope, semitones, targetKey.label].join(':'),
    ownerSongId: owner.id,
    ownerSongName: owner.name,
    targetSongId: targetSong.id,
    targetSongName: targetSong.name,
    scope,
    semitones,
    targetKey,
    affectedStemIds: affected.map(stem => stem.id),
    affectedStemNames: affected.map(stem => stem.name),
    warnings: keyScopeWarnings(stems, owner, scope),
    label: 'Shift ' + owner.name + ' ' + scopeLabel(scope) + ' ' +
      semitoneLabel(semitones) + ' to ' + targetKey.label,
    recommended: false,
  }
}

export function recommendKeyMatch(stems: Stem[], reference: Song, source: Song): KeyMatchRecommendation {
  const unavailable: KeyMatchRecommendation = {
    kind: 'unavailable', compatible: false, options: [], recommended: null,
    summary: 'Key match unavailable until both keys are known.', nearestSemitones: null,
  }
  if (source.id === reference.id) return unavailable
  const sourceKey = effectiveKey(source.analysis)
  const referenceKey = effectiveReferenceKey(reference)
  const referenceBase = effectiveKey(reference.analysis)
  if (!sourceKey || !referenceKey || !referenceBase) return unavailable
  if (keysCompatible(sourceKey, referenceKey)) {
    return {
      kind: 'compatible', compatible: true, options: [], recommended: null,
      summary: 'Keys are compatible (' + sourceKey.label + ' ↔ ' + referenceKey.label +
        ') — no shift needed.',
      nearestSemitones: 0,
    }
  }
  const sourceShift = findKeyShift(sourceKey, referenceKey)
  const referenceShift = reference.keyMatch?.status === 'applied'
    ? null : findKeyShift(referenceKey, sourceKey)
  const options: KeyMatchOption[] = []
  if (sourceShift !== null) {
    const whole = makeOption(stems, source, reference, 'whole-song-except-drums',
      sourceShift, referenceKey)
    if (whole) options.push(whole)
    const vocals = makeOption(stems, source, reference, 'vocals-only',
      sourceShift, referenceKey)
    if (vocals) options.push(vocals)
  }
  if (referenceShift !== null) {
    const whole = makeOption(stems, reference, source, 'whole-song-except-drums',
      referenceShift, sourceKey)
    if (whole) options.push(whole)
    const vocals = makeOption(stems, reference, source, 'vocals-only',
      referenceShift, sourceKey)
    if (vocals) options.push(vocals)
  }
  if (!options.length) {
    const nearest = nearestKeyShift(sourceKey, referenceKey)
    return {
      kind: 'beyond-limit', compatible: false, options: [], recommended: null,
      summary: 'No automatic key match within ±3 semitones; nearest compatible shift is ' +
        semitoneLabel(nearest) + ' — manual override required.',
      nearestSemitones: nearest,
    }
  }
  const soloing = stems.some(stem => stem.solo)
  const audible = new Set(stems.filter(stem => level(stem, soloing) > 0).map(stem => stem.id))
  const audibleInstrumentals = new Set(stems.filter(stem => {
    const sound = stem.sound.toLowerCase()
    return audible.has(stem.id) && sound !== 'drums' && sound !== 'vocals'
  }).map(stem => stem.id))
  function score(option: KeyMatchOption) {
    return [
      option.warnings.length,
      option.affectedStemIds.filter(id => audibleInstrumentals.has(id)).length,
      Math.abs(option.semitones),
      option.affectedStemIds.filter(id => audible.has(id)).length,
      option.affectedStemIds.length,
      option.scope === 'vocals-only' ? 0 : 1,
      option.ownerSongId === source.id ? 0 : 1,
    ]
  }
  options.sort((a, b) => {
    const left = score(a)
    const right = score(b)
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i]
    return 0
  })
  options[0].recommended = true
  return {
    kind: 'options', compatible: false, options,
    recommended: options[0], summary: options[0].label,
    nearestSemitones: options[0].semitones,
  }
}
