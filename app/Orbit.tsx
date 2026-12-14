import { memo } from 'react'

// A vinyl record with a tilted orbit. The same silhouette doubles as the wordmark icon.
export const Orbit = memo(function Orbit({ id }: { id: string }) {
  const fill = (part: string) => 'url(#' + id + '-' + part + ')'
  return <svg className="orbit" viewBox="-130 -96 260 192" aria-hidden="true">
    <defs>
      <linearGradient id={id + '-rim'} x2=".8" y2="1">
        <stop stopColor="#ffeb95"/><stop offset=".28" stopColor="#ff70b0"/>
        <stop offset=".64" stopColor="#9164ff"/><stop offset="1" stopColor="#67f6e8"/>
      </linearGradient>
      <linearGradient id={id + '-label'} x2=".3" y2="1">
        <stop stopColor="#ffdf83"/><stop offset=".62" stopColor="#ff608e"/><stop offset="1" stopColor="#ff42da"/>
      </linearGradient>
      <linearGradient id={id + '-ring'} x2="1" y2="0">
        <stop stopColor="#ff6895"/><stop offset=".38" stopColor="#ffda84"/>
        <stop offset=".76" stopColor="#9bfcff"/><stop offset="1" stopColor="#5be5ff"/>
      </linearGradient>
      <path id={id + '-star'} d="M0 -12 Q1 0 10 0 Q1 0 0 12 Q-1 0 -10 0 Q-1 0 0 -12" />
    </defs>
    <g transform="rotate(-23)">
      <ellipse rx="119" ry="22" fill="none" stroke={fill('ring')} strokeWidth="3"/>
      <circle r="73" fill={fill('rim')}/>
      <circle r="68" fill="#110f2a"/>
      <g className="grooves">
        {Array.from({ length: 12 }, (_, i) =>
          <circle key={i} r={31 + 3 * i} stroke={fill('rim')} opacity={i % 4 ? .24 : .62} fill="none" />)}
        <path d="M0 0L-30 -60A67 67 0 0 1 13 -66ZM0 0L30 60A67 67 0 0 1 -13 66Z" fill={fill('rim')} opacity=".45"/>
      </g>
      <circle r="27" fill={fill('label')}/>
      <circle r="19" stroke="#301338" fill="none" opacity=".45" />
      <circle r="7" fill="#17112e"/>
      <path d="M-119 0A119 22 0 0 0 119 0" stroke="#130e29" strokeWidth="8" fill="none"/>
      <path d="M-119 0A119 22 0 0 0 119 0" stroke={fill('ring')} strokeWidth="5" fill="none"/>
      <circle cx="83" cy="16" r="6" fill="#dcffff"/>
    </g>
    <use href={'#' + id + '-star'} x="-88" y="-44" fill="#ffe7a2"/>
    <use href={'#' + id + '-star'} x="88" y="42" fill="#92fffc"/>
    <use href={'#' + id + '-star'} x="60" y="-72" fill="#ffc7ff"/>
  </svg>
})

export const Ribbons = memo(function Ribbons({ compact = false }: { compact?: boolean }) {
  return <svg className="ribbons" viewBox="0 0 1400 400" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="spectrum">
        <stop stopColor="#ff7e80"/><stop offset=".2" stopColor="#fd51be"/>
        <stop offset=".43" stopColor="#9161ff" stopOpacity={compact ? 1 : 0}/>
        <stop offset=".57" stopColor="#9161ff" stopOpacity={compact ? 1 : 0}/>
        <stop offset=".8" stopColor="#8377ff"/><stop offset="1" stopColor="#39f8ec"/>
      </linearGradient>
    </defs>
    <g fill="none" stroke="url(#spectrum)" strokeWidth={compact ? 4 : 1.4}>
      {Array.from({ length: 32 }, (_, i) => compact && i % 4 ? null :
        <path key={i} opacity={0.22 + i / 70} d={`M-20 ${60 + i * 6} C180 ${470 - i * 6} 240 ${-120 + i * 14} 420 ${165 + i}
        S610 130 700 165 S920 ${300 - i * 6} 1030 ${184 + i}
        S1250 ${-105 + i * 14} 1420 ${170 - i * 4}`} />)}
    </g>
  </svg>
})
