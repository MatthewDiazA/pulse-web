'use client'
import { useEffect, useRef, useCallback } from 'react'

// Default color loop: brand amber → orange → red → magenta → violet → electric blue, then back the
// same way. Going back (instead of wrapping) means blue never jumps straight to amber through a muddy grey.
const LOOP = ['#ffaa33', '#ff5a1f', '#ff1a4b', '#d4148c', '#7b2fff', '#3d5afe']
// Time to blend from one color to the next. Fast enough that even a quick tap — which then fades
// for ~1.2s — visibly travels through several colors instead of looking like a single orange.
const STEP_MS = 220

type RGB = [number, number, number]

function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

function rgba([r, g, b]: RGB, alpha: number): string {
  return `rgba(${r},${g},${b},${Math.max(0, alpha).toFixed(3)})`
}

// The color `ms` into a blot's life, starting `offset` steps into the loop, blended smoothly
function colorAt(stops: RGB[], offset: number, ms: number): RGB {
  const n = stops.length
  if (n === 1) return stops[0]
  const period = 2 * (n - 1)
  const pos = (offset + ms / STEP_MS) % period
  const i = Math.floor(pos)
  const f = pos - i
  const at = (k: number) => stops[k < n ? k : period - k]
  const a = at(i)
  const b = at((i + 1) % period)
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ]
}

function getMaxSize(intensity: number) {
  const base = typeof window !== 'undefined' && window.innerWidth <= 768 ? 110 : 224
  return base * intensity
}

type Blot = {
  id: number
  x: number
  y: number
  born: number
  offset: number
  phase: 'expanding' | 'holding' | 'fading'
  _fadeStart?: number
}

function haptic(pattern: number | number[]) {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern)
  } catch {}
}

interface TouchBlotProps {
  intensity?: number
  // Optional override for the default loop (e.g. an event's flyer colors), first color first
  palette?: string[]
}

const toStops = (palette?: string[]): RGB[] => (palette?.length ? palette : LOOP).map(hexToRgb)

export default function TouchBlot({ intensity = 1.0, palette }: TouchBlotProps) {
  const stopsRef = useRef<RGB[]>(toStops(palette))
  const blots = useRef<Map<number, Blot>>(new Map())
  const pointerToBlot = useRef<Map<number, number>>(new Map())
  const expandTimers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())
  const counter = useRef(0)
  // Each tap starts one color further along the loop: the first is the brand orange, the next ones differ
  const tapCount = useRef(0)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number>(0)
  // Whether the draw loop is going — it only runs while a glow is on screen
  const running = useRef(false)

  useEffect(() => { stopsRef.current = toStops(palette) }, [palette])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const now = Date.now()
    const MAX = getMaxSize(intensity)
    const EXPAND = 500
    const FADE = 1200
    const alphaScale = 0.4 + 0.6 * intensity
    const stops = stopsRef.current

    for (const [id, blot] of blots.current) {
      const age = now - blot.born
      let size = 0
      let alpha = 1

      if (blot.phase === 'expanding') {
        const t = Math.min(age / EXPAND, 1)
        size = (1 - Math.pow(2, -10 * t)) * MAX
        alpha = 0.65 * alphaScale
      } else if (blot.phase === 'holding') {
        size = MAX
        alpha = (0.55 + 0.08 * Math.sin(now * 0.004)) * alphaScale
      } else {
        const fadeAge = age - (blot._fadeStart ?? 0)
        const t = Math.min(fadeAge / FADE, 1)
        size = MAX + t * (MAX * 0.2)
        alpha = (1 - t) * alphaScale
        if (alpha <= 0) { blots.current.delete(id); continue }
      }

      // Keeps cycling the whole time it's on screen — while held and while fading
      const color = colorAt(stops, blot.offset, age)

      const grad = ctx.createRadialGradient(blot.x, blot.y, 0, blot.x, blot.y, size)
      grad.addColorStop(0,   rgba(color, alpha * 0.9))
      grad.addColorStop(0.3, rgba(color, alpha * 0.55))
      grad.addColorStop(0.7, rgba(color, alpha * 0.18))
      grad.addColorStop(1,   rgba(color, 0))

      ctx.globalCompositeOperation = 'screen'
      ctx.beginPath()
      ctx.arc(blot.x, blot.y, size, 0, Math.PI * 2)
      ctx.fillStyle = grad
      ctx.fill()

      const coreSize = size * (window.innerWidth <= 768 ? 0.12 : 0.18)
      const core = ctx.createRadialGradient(blot.x, blot.y, 0, blot.x, blot.y, coreSize)
      core.addColorStop(0, rgba([255, 255, 255], alpha * 0.55 * intensity))
      core.addColorStop(1, rgba(color, 0))
      ctx.beginPath()
      ctx.arc(blot.x, blot.y, coreSize, 0, Math.PI * 2)
      ctx.fillStyle = core
      ctx.fill()
    }

    // Nothing on screen: stop drawing and hide the canvas, so a full-screen blended layer
    // isn't costing the phone anything while people scroll
    if (blots.current.size === 0) {
      running.current = false
      canvas.style.visibility = 'hidden'
      return
    }
    rafRef.current = requestAnimationFrame(draw)
  }, [intensity])

  const wake = useCallback(() => {
    if (running.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    running.current = true
    canvas.style.visibility = 'visible'
    rafRef.current = requestAnimationFrame(draw)
  }, [draw])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const resize = () => { canvas.width = window.innerWidth; canvas.height = window.innerHeight }
    resize()
    window.addEventListener('resize', resize)
    return () => { window.removeEventListener('resize', resize); cancelAnimationFrame(rafRef.current); running.current = false }
  }, [draw])

  const startBlot = useCallback((pointerId: number, x: number, y: number) => {
    const id = ++counter.current
    pointerToBlot.current.set(pointerId, id)
    const blot: Blot = { id, x, y, born: Date.now(), offset: tapCount.current++, phase: 'expanding' }
    blots.current.set(id, blot)
    wake()
    haptic(8)

    const expandTimer = setTimeout(() => {
      const b = blots.current.get(id)
      if (b && b.phase === 'expanding') b.phase = 'holding'
    }, 500)
    expandTimers.current.set(id, expandTimer)
  }, [wake])

  const endBlot = useCallback((pointerId: number) => {
    const id = pointerToBlot.current.get(pointerId)
    if (id == null) return
    pointerToBlot.current.delete(pointerId)
    const expandTimer = expandTimers.current.get(id)
    if (expandTimer) { clearTimeout(expandTimer); expandTimers.current.delete(id) }
    const b = blots.current.get(id)
    if (b && b.phase !== 'fading') {
      b.phase = 'fading'
      b._fadeStart = Date.now() - b.born
      haptic(5)
    }
  }, [])

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      // Never swallow taps on form fields — preventDefault here stops inputs from focusing,
      // so nobody could type into them on pages that use this effect
      const t = e.target as Element | null
      if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault()
      startBlot(e.pointerId, e.clientX, e.clientY)
    }
    const onUp = (e: PointerEvent) => endBlot(e.pointerId)
    const onCancel = (e: PointerEvent) => endBlot(e.pointerId)
    window.addEventListener('pointerdown', onDown, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [startBlot, endBlot])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ position:'fixed', inset:0, width:'100vw', height:'100vh', pointerEvents:'none', zIndex:10, mixBlendMode:'screen', visibility:'hidden' }}
    />
  )
}
