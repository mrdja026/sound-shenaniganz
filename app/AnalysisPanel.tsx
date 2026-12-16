import { useEffect, useState, type CSSProperties } from 'react'
import type { KeyMatchScope, Song, Stem } from './Mixer'
import { proposedBeatOffset } from './clipMapping'
import {
  KEY_OPTIONS, effectiveBpm, effectiveKey, keyByLabel,
  type KeyInfo, type SongAnalysis,
} from './analysis'
import {
  effectiveReferenceKey, keyScopeWarnings, recommendKeyMatch, scopeLabel, semitoneLabel,
  type KeyMatchPlan, type KeyMatchRecommendation,
} from './matching'

const percent = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 100) + '%'
const bpmText = (value: number) => (Math.round(value * 10) / 10).toFixed(1)

function KeyMatchManual({ song, reference, stems, recommendation, onApplyKeyMatch }: {
  song: Song
  reference: Song
  stems: Stem[]
  recommendation: KeyMatchRecommendation
  onApplyKeyMatch: (plan: KeyMatchPlan) => void
}) {
  const referenceKey = effectiveReferenceKey(reference)
  const defaultScope: KeyMatchScope = recommendation.recommended?.scope ?? 'whole-song-except-drums'
  const defaultSemitones = recommendation.recommended?.semitones ??
    recommendation.nearestSemitones ?? 1
  const [scope, setScope] = useState<KeyMatchScope>(defaultScope)
  const [semitones, setSemitones] = useState(String(defaultSemitones))
  const signature = song.id + ':' + (recommendation.recommended?.id ?? recommendation.summary)
  useEffect(() => {
    setScope(defaultScope)
    setSemitones(String(defaultSemitones))
  }, [signature])
  const value = Number(semitones)
  const valid = referenceKey !== null && Number.isInteger(value) && value !== 0 &&
    Math.abs(value) <= 12
  const warnings = scope === 'vocals-only' ? keyScopeWarnings(stems, song, scope) : []
  return <div className="analysis-manual">
    <small>Manual key shift</small>
    <select aria-label={'Key match scope for ' + song.name} value={scope}
      onChange={event => setScope(event.target.value as KeyMatchScope)}>
      <option value="whole-song-except-drums">Whole song except Drums</option>
      <option value="vocals-only">Vocals only</option>
    </select>
    <input aria-label={'Semitone shift for ' + song.name} type="number" min="-12" max="12" step="1"
      value={semitones} onChange={event => setSemitones(event.target.value)} />
    {Number.isInteger(value) && Math.abs(value) > 3 &&
      <small className="analysis-warning">Outside recommended ±3 semitones — artifacts possible</small>}
    {warnings.map(warning => <small key={warning} className="analysis-warning">{warning}</small>)}
    <button className="analysis-action" aria-label={'Apply manual key match for ' + song.name}
      disabled={!valid} onClick={() => {
        if (!referenceKey || !valid) return
        onApplyKeyMatch({
          ownerSongId: song.id, targetSongId: reference.id,
          scope, semitones: value, targetKey: referenceKey,
        })
      }}>Apply manual key shift</button>
  </div>
}

function KeyMatchSection({ song, stems, reference, onApplyKeyMatch, onRevertKeyMatch }: {
  song: Song
  stems: Stem[]
  reference: Song
  onApplyKeyMatch: (plan: KeyMatchPlan) => void
  onRevertKeyMatch: (songId: string) => void
}) {
  const isReference = song.id === reference.id
  const match = song.keyMatch
  if (isReference && !match) return null
  if (match?.status === 'processing') {
    return <div className="analysis-match">
      <small>Key match</small>
      <span aria-label={'Key match status ' + song.name}>Matching key for {song.name}…</span>
    </div>
  }
  if (match?.status === 'applied') {
    return <div className="analysis-match">
      <small>Key match</small>
      <span aria-label={'Key match ' + song.name}>
        Shifted {scopeLabel(match.scope)} {semitoneLabel(match.semitones)} to {match.targetKey.label}
      </span>
      <small>Drums unchanged</small>
      <button className="analysis-action" aria-label={'Revert key match for ' + song.name}
        onClick={() => onRevertKeyMatch(song.id)}>Revert key match</button>
    </div>
  }
  if (isReference) {
    return <div className="analysis-match">
      <small>Key match</small>
      {match?.status === 'failed' &&
        <p className="analysis-warning">Key match failed: {match.error ?? 'Unknown error'}</p>}
      {match?.status === 'stale' &&
        <p className="analysis-warning">Key match stale — apply again.</p>}
      {match && <button className="analysis-action" aria-label={'Retry key match for ' + song.name}
        onClick={() => onApplyKeyMatch({
          ownerSongId: song.id, targetSongId: match.targetSongId,
          scope: match.scope, semitones: match.semitones, targetKey: match.targetKey,
        })}>Retry key match</button>}
    </div>
  }
  const recommendation = recommendKeyMatch(stems, reference, song)
  return <div className="analysis-match">
    <small>Key match</small>
    {match?.status === 'failed' &&
      <p className="analysis-warning">Key match failed: {match.error ?? 'Unknown error'}</p>}
    {match?.status === 'stale' &&
      <p className="analysis-warning">Key match stale — apply again.</p>}
    {recommendation.kind === 'compatible' && <span>{recommendation.summary}</span>}
    {recommendation.kind === 'unavailable' && <span>{recommendation.summary}</span>}
    {recommendation.kind === 'beyond-limit' && <span>{recommendation.summary}</span>}
    {recommendation.options.map(option =>
      <div className="key-option" key={option.id}>
        <button className="analysis-action" aria-label={option.label}
          onClick={() => onApplyKeyMatch(option)}>
          {option.label}
        </button>
        {option.recommended && <small className="analysis-tag">Recommended</small>}
        <small>Affects: {option.affectedStemNames.join(', ')} (Drums unchanged)</small>
        {option.warnings.map(warning =>
          <small key={warning} className="analysis-warning">{warning}</small>)}
      </div>)}
    {match?.status === 'failed' &&
      <button className="analysis-action" aria-label={'Retry key match for ' + song.name}
        onClick={() => onApplyKeyMatch({
          ownerSongId: song.id, targetSongId: match.targetSongId,
          scope: match.scope, semitones: match.semitones, targetKey: match.targetKey,
        })}>Retry key match</button>}
    {recommendation.kind !== 'unavailable' &&
      <KeyMatchManual song={song} reference={reference} stems={stems}
        recommendation={recommendation} onApplyKeyMatch={onApplyKeyMatch} />}
  </div>
}

function AnalysisCard({ song, analysis, isReference, referenceSong, referenceBpm, stems,
  onManualBpm, onManualKey, onRetry, onMatchTempo, onRevertTempo, onAlign,
  onApplyKeyMatch, onRevertKeyMatch }: {
  song: Song
  analysis?: SongAnalysis
  isReference: boolean
  referenceSong: Song
  referenceBpm: number | null
  stems: Stem[]
  onManualBpm: (songId: string, value: number | undefined) => void
  onManualKey: (songId: string, key: KeyInfo | undefined) => void
  onRetry: (songId: string) => void
  onMatchTempo: (songId: string) => void
  onRevertTempo: (songId: string) => void
  onAlign: (songId: string, offset: number) => void
  onApplyKeyMatch: (plan: KeyMatchPlan) => void
  onRevertKeyMatch: (songId: string) => void
}) {
  const result = analysis?.result
  const bpm = effectiveBpm(analysis)
  const key = effectiveKey(analysis)
  const manual = analysis?.manualBpm !== undefined || analysis?.manualKey !== undefined
  const tempoMatch = song.tempoMatch
  const ratio = bpm !== null && referenceBpm !== null && bpm > 0 ? referenceBpm / bpm : null
  const aligned = !isReference ? proposedBeatOffset(song, referenceSong, stems) : null
  const movement = aligned === null ? 0 : aligned - song.offset
  const canAlign = aligned !== null && !stems.some(stem => stem.song.id === song.id && stem.clips?.some(clip => clip.start + movement < -1e-8))
  const [open, setOpen] = useState(true)
  const working = !analysis || analysis.status === 'analyzing' ||
    tempoMatch?.status === 'processing' || song.keyMatch?.status === 'processing'
  const workingLabel = !analysis || analysis.status === 'analyzing'
    ? 'Analyzing…'
    : tempoMatch?.status === 'processing'
      ? 'Matching tempo…'
      : song.keyMatch?.status === 'processing' ? 'Matching key…' : 'Working…'
  return <details className="analysis-card" aria-label={'Analysis ' + song.name} open={open}
    onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open) }}
    style={{ '--analysis-color': song.color } as CSSProperties}>
    <summary className="analysis-song">
      <i style={{ background: song.color }} />
      <b title={song.name}>{song.name}</b>
      {isReference && <small className="analysis-reference" aria-label={'Reference song ' + song.name}>
        Reference</small>}
      {working && <span className="analysis-working">
        <span className="analysis-spinner" aria-hidden="true" />{workingLabel}</span>}
      {analysis?.status === 'failed' && <small className="analysis-failed">Failed</small>}
      {analysis?.status === 'ready' && result &&
        <small className="analysis-summary">
          {bpm === null ? 'BPM —' : bpmText(bpm) + ' BPM'} · {key?.label ?? 'Key —'}
        </small>}
    </summary>
    <div className="analysis-body">
    {(!analysis || analysis.status === 'analyzing') &&
      <p className="analysis-status">Analyzing {song.name}…</p>}
    {analysis?.status === 'failed' && <>
      <p role="alert">Analysis failed: {analysis.error ?? 'Unknown error'}</p>
      <button className="analysis-action" aria-label={'Retry analysis ' + song.name}
        onClick={() => onRetry(song.id)}>Retry</button>
    </>}
    {analysis?.status === 'ready' && result && <>
      <div className="analysis-metrics">
        <div className="analysis-field">
          <small>Tempo</small>
          <strong aria-label={'Detected BPM ' + song.name}>
            {bpm === null ? 'Unknown' : bpmText(bpm) + ' BPM'}
          </strong>
          {analysis.manualBpm !== undefined && <small className="analysis-tag">manual</small>}
          {bpm !== null && <small>Confidence {percent(result.bpmConfidence)}</small>}
          {result.bpmConfidence < 0.5 && bpm !== null &&
            <small className="analysis-warning">Low tempo confidence</small>}
          {result.tempoFallback && <small>Full-mix tempo estimate</small>}
          <input aria-label={'BPM override for ' + song.name} type="number" min="20" max="300"
            step="0.1" placeholder={result.bpm === null ? 'Not detected' : bpmText(result.bpm)}
            value={analysis.manualBpm === undefined ? '' : String(analysis.manualBpm)}
            onChange={event => {
              const value = event.target.value
              if (!value) onManualBpm(song.id, undefined)
              else {
                const parsed = Number(value)
                if (Number.isFinite(parsed) && parsed > 0) onManualBpm(song.id, parsed)
              }
            }} />
          {result.bpmAlternatives.length > 0 && <div className="analysis-alternatives">
            {result.bpmAlternatives.map(option =>
              <button key={option.label} aria-label={'Use ' + option.label + ' tempo ' +
                bpmText(option.bpm) + ' BPM for ' + song.name}
                onClick={() => onManualBpm(song.id, option.bpm)}>
                {bpmText(option.bpm)} <small>{option.label}</small>
              </button>)}
          </div>}
        </div>
        <div className="analysis-field">
          <small>Key</small>
          <strong aria-label={'Detected key ' + song.name}>
            {key === null ? 'Unknown' : key.label + ' · ' + key.camelot}
          </strong>
          {analysis.manualKey && <small className="analysis-tag">manual</small>}
          {key !== null && <small>Confidence {percent(result.keyConfidence)}</small>}
          {result.keyConfidence < 0.5 && key !== null &&
            <small className="analysis-warning">Low key confidence</small>}
          <select aria-label={'Key override for ' + song.name}
            value={analysis.manualKey?.label ?? ''}
            onChange={event => onManualKey(song.id, event.target.value
              ? keyByLabel(event.target.value) : undefined)}>
            <option value="">{result.key ? 'Detected: ' + result.key.label : 'Not detected'}</option>
            {KEY_OPTIONS.map(option => <option key={option.label} value={option.label}>
              {option.label} ({option.camelot})
            </option>)}
          </select>
          {result.keyAlternatives.length > 0 && <div className="analysis-alternatives">
            {result.keyAlternatives.slice(0, 3).map(option =>
              <button key={option.label} aria-label={'Use key ' + option.label + ' for ' + song.name}
                onClick={() => onManualKey(song.id, option)}>
                {option.label} <small>{option.camelot}</small>
              </button>)}
          </div>}
        </div>
      </div>
      <div className="analysis-beat">
        <small>Beat grid</small>
        <span>{result.firstBeat === null ? 'Unavailable' :
          'Beat ' + result.firstBeat.toFixed(2) + ' s' +
          (result.downbeat === null ? '' : ' · Downbeat ' + result.downbeat.toFixed(2) + ' s')}</span>
        <small>Confidence {percent(result.beatConfidence)}</small>
      </div>
      {manual && <button className="analysis-action" aria-label={'Use detected analysis for ' + song.name}
        onClick={() => { onManualBpm(song.id, undefined); onManualKey(song.id, undefined) }}>
        Use detected
      </button>}
    </>}
    {analysis?.status === 'ready' && result && <div className="analysis-match">
      <small>Tempo match</small>
      {isReference ? <>
        <span aria-label={'Reference tempo ' + song.name}>
          {bpm === null ? 'Reference tempo unknown' : 'Reference ' + bpmText(bpm) + ' BPM'}
        </span>
        <small>Other source songs match this tempo.</small>
      </> : bpm === null || referenceBpm === null ? <>
        <span>Tempo match unavailable until both BPMs are known.</span>
      </> : tempoMatch?.status === 'processing' ? <>
        <span aria-label={'Tempo match status ' + song.name}>
          Matching {song.name} to {bpmText(referenceBpm)} BPM…
        </span>
      </> : tempoMatch?.status === 'applied' ? <>
        <span aria-label={'Tempo match ' + song.name}>
          Matched to {bpmText(tempoMatch.targetBpm)} BPM (×{tempoMatch.ratio.toFixed(3)})
        </span>
        <button className="analysis-action" aria-label={'Revert tempo match for ' + song.name}
          onClick={() => onRevertTempo(song.id)}>Revert tempo match</button>
      </> : <>
        {tempoMatch?.status === 'failed' &&
          <p className="analysis-warning">Tempo match failed: {tempoMatch.error ?? 'Unknown error'}</p>}
        {tempoMatch?.status === 'stale' &&
          <p className="analysis-warning">Tempo match stale — apply again.</p>}
        {ratio !== null && <>
          <span>Target {bpmText(referenceBpm)} BPM · ×{ratio.toFixed(3)}</span>
          {Math.abs(ratio - 1) > 0.15 &&
            <small className="analysis-warning">Large stretch — artifacts possible</small>}
          <button className="analysis-action" aria-label={'Match tempo for ' + song.name}
            onClick={() => onMatchTempo(song.id)}>
            {tempoMatch?.status === 'failed' ? 'Retry tempo match' : 'Match tempo'}
          </button>
        </>}
      </>}
    </div>}
    {!isReference && aligned !== null && <div className="analysis-match">
      <small>Beat alignment</small><span>Proposed movement: {movement >= 0 ? '+' : ''}{movement.toFixed(3)} s</span>
      {!canAlign && <span>Cannot move passages before the start of the timeline.</span>}
      <button className="analysis-action" aria-label={'Apply beat alignment for ' + song.name} disabled={!canAlign || working} onClick={() => onAlign(song.id, aligned)}>Apply beat alignment</button>
    </div>}
    {analysis?.status === 'ready' && result &&
      <KeyMatchSection song={song} stems={stems} reference={referenceSong}
        onApplyKeyMatch={onApplyKeyMatch} onRevertKeyMatch={onRevertKeyMatch} />}
    </div>
  </details>
}

export function AnalysisPanel({ songs, stems, onManualBpm, onManualKey, onRetry,
  onMatchTempo, onRevertTempo, onApplyKeyMatch, onRevertKeyMatch, onAlign }: {
  songs: Song[]
  stems: Stem[]
  onManualBpm: (songId: string, value: number | undefined) => void
  onManualKey: (songId: string, key: KeyInfo | undefined) => void
  onRetry: (songId: string) => void
  onMatchTempo: (songId: string) => void
  onRevertTempo: (songId: string) => void
  onAlign: (songId: string, offset: number) => void
  onApplyKeyMatch: (plan: KeyMatchPlan) => void
  onRevertKeyMatch: (songId: string) => void
}) {
  const [open, setOpen] = useState(true)
  if (!songs.length) return null
  const reference = songs[0]
  const referenceBpm = effectiveBpm(reference.analysis)
  const working = songs.some(song => !song.analysis || song.analysis.status === 'analyzing' ||
    song.tempoMatch?.status === 'processing' || song.keyMatch?.status === 'processing')
  return <details className="analysis-panel" aria-label="Song analysis" open={open}
    onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open) }}>
    <summary className="analysis-title">
      <small>Song analysis</small>
      {working && <span className="analysis-working">
        <span className="analysis-spinner" aria-hidden="true" />Working…</span>}
      <span className="analysis-title-hint">
        Detected tempo, key and beat grid per source song; correct manually if needed.
      </span>
    </summary>
    <div className="analysis-cards">
      {songs.map(song => <div key={song.id} inert={stems.some(stem => stem.unavailable && (stem.song.id === song.id || stem.song.id === reference.id))}>
        <AnalysisCard song={song} analysis={song.analysis}
        isReference={song.id === reference.id} referenceSong={reference} referenceBpm={referenceBpm}
        stems={stems.filter(stem => !stem.unavailable)}
        onManualBpm={onManualBpm} onManualKey={onManualKey} onRetry={onRetry}
        onMatchTempo={onMatchTempo} onRevertTempo={onRevertTempo}
        onAlign={onAlign}
        onApplyKeyMatch={onApplyKeyMatch} onRevertKeyMatch={onRevertKeyMatch} /></div>)}
    </div>
  </details>
}
