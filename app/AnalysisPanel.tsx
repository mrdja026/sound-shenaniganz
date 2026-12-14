import type { CSSProperties } from 'react'
import type { Song } from './Mixer'
import {
  KEY_OPTIONS, effectiveBpm, effectiveKey, keyByLabel,
  type KeyInfo, type SongAnalysis,
} from './analysis'

const percent = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 100) + '%'
const bpmText = (value: number) => (Math.round(value * 10) / 10).toFixed(1)

function AnalysisCard({ song, analysis, onManualBpm, onManualKey, onRetry }: {
  song: Song
  analysis?: SongAnalysis
  onManualBpm: (songId: string, value: number | undefined) => void
  onManualKey: (songId: string, key: KeyInfo | undefined) => void
  onRetry: (songId: string) => void
}) {
  const result = analysis?.result
  const bpm = effectiveBpm(analysis)
  const key = effectiveKey(analysis)
  const manual = analysis?.manualBpm !== undefined || analysis?.manualKey !== undefined
  return <article className="analysis-card" aria-label={'Analysis ' + song.name}
    style={{ '--analysis-color': song.color } as CSSProperties}>
    <div className="analysis-song"><i style={{ background: song.color }} /><b>{song.name}</b></div>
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
  </article>
}

export function AnalysisPanel({ songs, onManualBpm, onManualKey, onRetry }: {
  songs: Song[]
  onManualBpm: (songId: string, value: number | undefined) => void
  onManualKey: (songId: string, key: KeyInfo | undefined) => void
  onRetry: (songId: string) => void
}) {
  if (!songs.length) return null
  return <section className="analysis-panel" aria-label="Song analysis">
    <div className="analysis-title"><small>Song analysis</small>
      <span>Detected tempo, key and beat grid per source song; correct manually if needed.</span></div>
    {songs.map(song => <AnalysisCard key={song.id} song={song} analysis={song.analysis}
      onManualBpm={onManualBpm} onManualKey={onManualKey} onRetry={onRetry} />)}
  </section>
}
