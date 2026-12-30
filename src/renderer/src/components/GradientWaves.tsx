import { memo, useEffect, useRef } from 'react';
import './GradientWaves.css';

export interface GradientWavesProps {
  horizonColor?: string;
  waveColor?: string;
  crestColor?: string;
  backgroundColor?: string;
  lightMode?: boolean;
  speed?: number;
  amplitude?: number;
  waveScale?: number;
  waveRatio?: number;
  swell?: number;
  turbulence?: number;
  tilt?: number;
  zoom?: number;
  height?: number;
  fogDepth?: number;
  relief?: number;
  lightAngle?: number;
  sheen?: number;
  brightness?: number;
  opacity?: number;
  grain?: number | boolean;
  quality?: 'low' | 'medium' | 'high';
  intro?: boolean;
  mouseInteraction?: boolean;
  parallaxStrength?: number;
  mouseStrength?: number;
  swellOnClick?: boolean;
  paused?: boolean;
  dpr?: number;
  className?: string;
  style?: React.CSSProperties;
}

function hexToRgba(hex: string, alpha: number): string {
  let h = String(hex || '').replace('#', '').trim();
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = Number.parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return `rgba(59, 130, 246, ${alpha})`;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

interface RibbonSpec {
  baseY: number;
  amp: number;
  freqA: number;
  freqB: number;
  speedA: number;
  speedB: number;
  phase: number;
  thickness: number;
  depth: number;
  fillAlpha: number;
  crestAlpha: number;
}

const RIBBONS: ReadonlyArray<RibbonSpec> = [
  { baseY: 0.34, amp: 0.085, freqA: 1.55, freqB: 3.1, speedA: 0.24, speedB: -0.17, phase: 0.3, thickness: 0.42, depth: 0.35, fillAlpha: 0.22, crestAlpha: 0.26 },
  { baseY: 0.44, amp: 0.095, freqA: 1.9, freqB: 3.7, speedA: -0.21, speedB: 0.19, phase: 1.7, thickness: 0.44, depth: 0.52, fillAlpha: 0.26, crestAlpha: 0.34 },
  { baseY: 0.54, amp: 0.08, freqA: 2.25, freqB: 4.3, speedA: 0.29, speedB: -0.22, phase: 3.1, thickness: 0.40, depth: 0.72, fillAlpha: 0.24, crestAlpha: 0.38 },
  { baseY: 0.65, amp: 0.07, freqA: 1.75, freqB: 3.5, speedA: -0.26, speedB: 0.24, phase: 4.5, thickness: 0.38, depth: 0.90, fillAlpha: 0.20, crestAlpha: 0.32 },
  { baseY: 0.76, amp: 0.055, freqA: 2.4, freqB: 4.8, speedA: 0.33, speedB: -0.27, phase: 5.8, thickness: 0.34, depth: 1.0, fillAlpha: 0.16, crestAlpha: 0.24 },
];

function GradientWaves({
  horizonColor = '#3b82f6',
  waveColor = '#7dd3fc',
  crestColor = '#f0f9ff',
  backgroundColor = '#09090b',
  lightMode = false,
  speed = 0.38,
  amplitude = 2.4,
  sheen = 0.38,
  opacity = 0.86,
  quality = 'medium',
  mouseInteraction = false,
  parallaxStrength = 0.12,
  mouseStrength = 0.25,
  paused = false,
  dpr: dprProp,
  className = '',
  style,
}: GradientWavesProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 1280;
    let height = 720;
    let dpr = 1;
    let rafId = 0;
    let visible = true;
    let targetMx = 0;
    let targetMy = 0;
    let curMx = 0;
    let curMy = 0;
    let simTime = 0;
    let lastTs = performance.now();

    const segments = quality === 'high' ? 42 : quality === 'low' ? 22 : 32;
    const ampScale = Math.min(1.6, Math.max(0.55, amplitude / 2.2));
    const modeAlphaScale = lightMode ? 0.58 : 1.0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(320, Math.round(rect.width || window.innerWidth || 1280));
      height = Math.max(240, Math.round(rect.height || window.innerHeight || 720));
      const maxDpr = dprProp ?? (quality === 'high' ? 1.5 : 1.15);
      dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };

    const drawFrame = (ts: number, advance: boolean) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      if (advance) {
        simTime += dt * Math.max(0.08, speed);
      }
      const lerp = advance ? Math.min(1, dt * 4.5) : 1;
      curMx += (targetMx - curMx) * lerp;
      curMy += (targetMy - curMy) * lerp;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // 1. Atmospheric aurora bloom pools
      const bloomX1 = width * (0.24 + 0.06 * Math.sin(simTime * 0.42)) + curMx * 26;
      const bloomY1 = height * (0.18 + 0.04 * Math.cos(simTime * 0.36)) + curMy * 18;
      const bloom1 = ctx.createRadialGradient(bloomX1, bloomY1, 0, bloomX1, bloomY1, width * 0.56);
      bloom1.addColorStop(0, hexToRgba(horizonColor, 0.30 * opacity * modeAlphaScale));
      bloom1.addColorStop(0.55, hexToRgba(waveColor, 0.11 * opacity * modeAlphaScale));
      bloom1.addColorStop(1, hexToRgba(horizonColor, 0));
      ctx.fillStyle = bloom1;
      ctx.fillRect(0, 0, width, height);

      const bloomX2 = width * (0.78 + 0.05 * Math.cos(simTime * 0.34)) - curMx * 22;
      const bloomY2 = height * (0.16 + 0.05 * Math.sin(simTime * 0.48)) + curMy * 14;
      const bloom2 = ctx.createRadialGradient(bloomX2, bloomY2, 0, bloomX2, bloomY2, width * 0.52);
      bloom2.addColorStop(0, hexToRgba(waveColor, 0.22 * opacity * modeAlphaScale));
      bloom2.addColorStop(0.5, hexToRgba(horizonColor, 0.09 * opacity * modeAlphaScale));
      bloom2.addColorStop(1, hexToRgba(waveColor, 0));
      ctx.fillStyle = bloom2;
      ctx.fillRect(0, 0, width, height);

      // 2. Layered organic silk ribbons
      ctx.save();
      ctx.globalCompositeOperation = lightMode ? 'source-over' : 'screen';

      for (let rIdx = 0; rIdx < RIBBONS.length; rIdx++) {
        const r = RIBBONS[rIdx];
        const pxShift = curMx * parallaxStrength * 140 * r.depth;
        const pyShift = curMy * parallaxStrength * 70 * r.depth;
        const baseY = height * r.baseY + pyShift;
        const bandH = height * r.thickness;
        const amp = height * r.amp * ampScale;

        const ptsX = new Float32Array(segments + 1);
        const ptsY = new Float32Array(segments + 1);

        for (let i = 0; i <= segments; i++) {
          const u = i / segments;
          const x = -24 + u * (width + 48);
          const nx = u * Math.PI * 2 + pxShift * 0.0025;
          const waveA = Math.sin(nx * r.freqA + simTime * r.speedA * 4.2 + r.phase);
          const waveB = Math.cos(nx * r.freqB + simTime * r.speedB * 3.4 - r.phase * 0.7) * 0.48;
          const swellWave = Math.sin(u * Math.PI + simTime * 0.55 + rIdx) * 0.25;
          const cursorDist = Math.abs(u - (curMx * 0.5 + 0.5));
          const cursorLift = mouseInteraction
            ? Math.exp(-cursorDist * cursorDist * 10) * curMy * mouseStrength * 26 * r.depth
            : 0;
          ptsX[i] = x;
          ptsY[i] = baseY + (waveA + waveB + swellWave) * amp + cursorLift;
        }

        // Fill translucent silk curtain below the crest
        ctx.beginPath();
        ctx.moveTo(ptsX[0], ptsY[0]);
        for (let i = 0; i < segments; i++) {
          const mx = (ptsX[i] + ptsX[i + 1]) * 0.5;
          const my = (ptsY[i] + ptsY[i + 1]) * 0.5;
          ctx.quadraticCurveTo(ptsX[i], ptsY[i], mx, my);
        }
        ctx.lineTo(ptsX[segments], ptsY[segments]);
        ctx.lineTo(width + 24, baseY + bandH + amp);
        ctx.lineTo(-24, baseY + bandH + amp);
        ctx.closePath();

        const ribbonGrad = ctx.createLinearGradient(0, baseY - amp, 0, baseY + bandH);
        const a = r.fillAlpha * opacity * modeAlphaScale;
        ribbonGrad.addColorStop(0, hexToRgba(crestColor, a * (0.45 + sheen * 0.5)));
        ribbonGrad.addColorStop(0.22, hexToRgba(waveColor, a));
        ribbonGrad.addColorStop(0.62, hexToRgba(horizonColor, a * 0.72));
        ribbonGrad.addColorStop(1, hexToRgba(horizonColor, 0));
        ctx.fillStyle = ribbonGrad;
        ctx.fill();

        // Luminous silk crest sheen line along upper ridge
        ctx.beginPath();
        ctx.moveTo(ptsX[0], ptsY[0]);
        for (let i = 0; i < segments; i++) {
          const mx = (ptsX[i] + ptsX[i + 1]) * 0.5;
          const my = (ptsY[i] + ptsY[i + 1]) * 0.5;
          ctx.quadraticCurveTo(ptsX[i], ptsY[i], mx, my);
        }
        ctx.lineTo(ptsX[segments], ptsY[segments]);

        const crestGrad = ctx.createLinearGradient(0, 0, width, 0);
        const ca = r.crestAlpha * (0.55 + sheen * 0.65) * opacity * modeAlphaScale;
        crestGrad.addColorStop(0, hexToRgba(waveColor, 0));
        crestGrad.addColorStop(0.25, hexToRgba(crestColor, ca));
        crestGrad.addColorStop(0.55, hexToRgba(waveColor, ca * 0.85));
        crestGrad.addColorStop(0.82, hexToRgba(crestColor, ca * 0.9));
        crestGrad.addColorStop(1, hexToRgba(waveColor, 0));
        ctx.strokeStyle = crestGrad;
        ctx.lineWidth = 1.2 + r.depth * 0.9;
        ctx.stroke();
      }

      ctx.restore();
    };

    let focused = document.hasFocus();

    const tick = (ts: number) => {
      rafId = 0;
      if (!visible || !focused || paused || document.hidden || reducedMotion) return;
      drawFrame(ts, true);
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (rafId || !visible || !focused || paused || document.hidden) return;
      if (reducedMotion) {
        drawFrame(performance.now(), false);
        return;
      }
      lastTs = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onVisibility = () => {
      if (document.hidden) stopLoop();
      else start();
    };

    const onBlur = () => {
      focused = false;
      stopLoop();
    };

    const onFocus = () => {
      focused = true;
      start();
    };

    const onMove = (e: PointerEvent) => {
      if (!mouseInteraction || paused || reducedMotion) return;
      targetMx = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
      targetMy = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
    };

    const onLeave = () => {
      targetMx = 0;
      targetMy = 0;
    };

    const resizeObs = new ResizeObserver(() => {
      resize();
      if (reducedMotion || paused) drawFrame(performance.now(), false);
    });
    resizeObs.observe(container);

    const io = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (!visible && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (visible) {
        start();
      }
    });
    io.observe(container);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    if (mouseInteraction) {
      window.addEventListener('pointermove', onMove, { passive: true });
      document.documentElement.addEventListener('pointerleave', onLeave);
    }

    resize();
    if (reducedMotion || paused || !focused) {
      drawFrame(performance.now(), false);
    } else {
      start();
    }

    return () => {
      visible = false;
      stopLoop();
      resizeObs.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      if (mouseInteraction) {
        window.removeEventListener('pointermove', onMove);
        document.documentElement.removeEventListener('pointerleave', onLeave);
      }
    };
  }, [
    horizonColor,
    waveColor,
    crestColor,
    lightMode,
    speed,
    amplitude,
    sheen,
    opacity,
    quality,
    mouseInteraction,
    parallaxStrength,
    mouseStrength,
    paused,
    dprProp,
  ]);

  return (
    <div
      ref={containerRef}
      className={[
        'gradient-waves-container',
        lightMode ? 'is-light' : 'is-dark',
        paused ? 'is-paused' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ ...style, backgroundColor }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="gradient-waves-canvas" />
      <div className="gradient-waves-vignette" />
    </div>
  );
}

export default memo(GradientWaves);
