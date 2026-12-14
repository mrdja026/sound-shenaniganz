import { memo, useEffect, useRef } from 'react'

export const Waveform = memo(function Waveform({ buffer, name, duration }: {
  buffer: AudioBuffer
  name: string
  duration: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
    const observer = new ResizeObserver(() => {
      const ratio = window.devicePixelRatio
      const width = canvas.width = Math.round(canvas.clientWidth * ratio)
      const height = canvas.height = Math.round(canvas.clientHeight * ratio)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = getComputedStyle(canvas).color
      const step = buffer.length / width
      for (let x = 0; x < width; x++) {
        let peak = 0
        const end = Math.min(buffer.length, Math.ceil((x + 1) * step))
        for (const channel of channels) {
          for (let i = Math.floor(x * step); i < end; i++) peak = Math.max(peak, Math.abs(channel[i]))
        }
        const size = Math.max(ratio, peak * height)
        ctx.fillRect(x, (height - size) / 2, 1, size)
      }
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [buffer])

  return <canvas ref={ref} role="img" aria-label={name + ' waveform'}
    style={{ width: 100 * buffer.duration / duration + '%' }} />
})
