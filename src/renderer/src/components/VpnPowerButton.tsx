import { type CSSProperties, useEffect, useId, useState } from 'react';
import './VpnPowerButton.css';

export type VpnOrbState = 'disconnected' | 'connecting' | 'reconnecting' | 'connected';

export interface VpnPowerButtonProps {
  state: VpnOrbState;
  sessionStartedAt?: number;
  ariaLabel: string;
  statusTitle: string;
  statusSubtitle: string;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

interface OrbParticle {
  x: number;
  y: number;
  size: number;
  color: string;
  delayMs: number;
  inDelayMs: number;
  floatDelay: string;
  dur: string;
  opacity: number;
}

// Radial burst positions modeled directly on the reference animation (frames 1.80s–4.50s),
// keeping the bottom caption zone clear so dots never collide with the status text.
const ORB_PARTICLES: OrbParticle[] = [
  { x: -124, y: -58, size: 7, color: '#dbeafe', delayMs: 0, inDelayMs: 20, floatDelay: '0s', dur: '3.4s', opacity: 0.85 },
  { x: -46, y: -112, size: 11, color: '#93c5fd', delayMs: 30, inDelayMs: 40, floatDelay: '-0.6s', dur: '3.9s', opacity: 0.95 },
  { x: 64, y: -102, size: 6, color: '#60a5fa', delayMs: 55, inDelayMs: 10, floatDelay: '-1.2s', dur: '3.1s', opacity: 0.85 },
  { x: 118, y: -50, size: 8, color: '#bae6fd', delayMs: 20, inDelayMs: 35, floatDelay: '-0.4s', dur: '3.6s', opacity: 0.9 },
  { x: 142, y: 10, size: 5, color: '#93c5fd', delayMs: 70, inDelayMs: 0, floatDelay: '-1.7s', dur: '2.9s', opacity: 0.8 },
  { x: 116, y: 66, size: 11, color: '#dbeafe', delayMs: 40, inDelayMs: 45, floatDelay: '-0.9s', dur: '4.1s', opacity: 0.95 },
  { x: 84, y: 106, size: 6, color: '#60a5fa', delayMs: 65, inDelayMs: 25, floatDelay: '-2.1s', dur: '3.3s', opacity: 0.8 },
  { x: -96, y: 84, size: 9, color: '#93c5fd', delayMs: 15, inDelayMs: 30, floatDelay: '-1.4s', dur: '3.7s', opacity: 0.9 },
  { x: -138, y: 26, size: 6, color: '#bae6fd', delayMs: 50, inDelayMs: 15, floatDelay: '-0.2s', dur: '3.2s', opacity: 0.82 },
  { x: -104, y: -16, size: 4, color: '#dbeafe', delayMs: 80, inDelayMs: 0, floatDelay: '-1.9s', dur: '2.8s', opacity: 0.72 },
];

// Seamless vertically-tiled silky sinusoidal wave paths (viewBox 0 0 100 200; repeats every 100 units)
const WAVE_PATH_OUTER =
  'M 0 0 L 42 0 C 70 25, 16 75, 42 100 C 70 125, 16 175, 42 200 L 0 200 Z';

const WAVE_PATH_INNER =
  'M 0 0 L 62 0 C 90 25, 34 75, 62 100 C 90 125, 34 175, 62 200 L 0 200 Z';

function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function VpnPowerButton({
  state,
  sessionStartedAt,
  ariaLabel,
  statusTitle,
  statusSubtitle,
  busy = false,
  disabled = false,
  onClick,
}: VpnPowerButtonProps) {
  const gradId = useId();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (state !== 'connected') {
      setElapsedSec(0);
      return;
    }
    const startedAt = sessionStartedAt ?? Date.now();
    setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [state, sessionStartedAt]);

  const captionKey = state === 'connected' ? 'connected' : state;
  const primaryText = state === 'connected' ? formatElapsed(elapsedSec) : statusTitle;

  return (
    <div className="vpn-orb-wrapper">
      <div className="vpn-orb-stage" data-state={state}>
        <span className="vpn-orb-halo vpn-orb-halo--1" aria-hidden="true" />
        <span className="vpn-orb-halo vpn-orb-halo--2" aria-hidden="true" />

        <div className="vpn-orb-particles" aria-hidden="true">
          {ORB_PARTICLES.map((dot, idx) => (
            <span
              key={idx}
              className="vpn-orb-dot"
              style={
                {
                  '--dot-x': `${dot.x}px`,
                  '--dot-y': `${dot.y}px`,
                  '--dot-size': `${dot.size}px`,
                  '--dot-color': dot.color,
                  '--dot-delay': `${dot.delayMs}ms`,
                  '--dot-in-delay': `${dot.inDelayMs}ms`,
                  '--dot-float-delay': dot.floatDelay,
                  '--dot-dur': dot.dur,
                  '--dot-opacity': dot.opacity,
                } as CSSProperties
              }
            />
          ))}
        </div>

        <button
          type="button"
          className="vpn-orb-btn"
          data-state={state}
          aria-label={ariaLabel}
          title={ariaLabel}
          aria-busy={busy}
          disabled={disabled}
          onClick={onClick}
        >
          {/* Connected orange liquid core with flowing cream side waves */}
          <span className="vpn-orb-liquid" aria-hidden="true">
            <span className="vpn-orb-liquid-bg" />
            <svg className="vpn-orb-wave vpn-orb-wave--left" viewBox="0 0 100 200" preserveAspectRatio="none">
              <path className="vpn-orb-wave-layer--inner" d={WAVE_PATH_INNER} />
              <path className="vpn-orb-wave-layer--outer" d={WAVE_PATH_OUTER} />
            </svg>
            <svg className="vpn-orb-wave vpn-orb-wave--right" viewBox="0 0 100 200" preserveAspectRatio="none">
              <path className="vpn-orb-wave-layer--inner" d={WAVE_PATH_INNER} />
              <path className="vpn-orb-wave-layer--outer" d={WAVE_PATH_OUTER} />
            </svg>
            <span className="vpn-orb-sparkle vpn-orb-sparkle--1" />
            <span className="vpn-orb-sparkle vpn-orb-sparkle--2" />
            <span className="vpn-orb-sparkle vpn-orb-sparkle--3" />
            <span className="vpn-orb-sparkle vpn-orb-sparkle--4" />
            <span className="vpn-orb-sparkle vpn-orb-sparkle--5" />
          </span>

          {/* Idle gradient Power icon */}
          <span className="vpn-orb-glyph vpn-orb-glyph--idle" aria-hidden="true">
            <svg
              className="vpn-orb-power-svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <defs>
                <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1="3" y1="2" x2="21" y2="22">
                  <stop offset="0%" stopColor="#93c5fd" />
                  <stop offset="50%" stopColor="#3b82f6" />
                  <stop offset="100%" stopColor="#1d4ed8" />
                </linearGradient>
              </defs>
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
              <line x1="12" y1="2" x2="12" y2="12" />
            </svg>
          </span>

          {/* Connecting rounded 4-point star */}
          <span className="vpn-orb-glyph vpn-orb-glyph--star" aria-hidden="true">
            <svg className="vpn-orb-star-svg" viewBox="0 0 64 64" fill="currentColor">
              <path d="M32 4 C36 4 38 22 42 26 C46 30 60 28 60 32 C60 36 46 34 42 38 C38 42 36 60 32 60 C28 60 26 42 22 38 C18 34 4 36 4 32 C4 28 18 30 22 26 C26 22 28 4 32 4 Z" />
            </svg>
          </span>

          {/* Connected crisp white Power icon */}
          <span className="vpn-orb-glyph vpn-orb-glyph--active" aria-hidden="true">
            <svg
              className="vpn-orb-power-svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
              <line x1="12" y1="2" x2="12" y2="12" />
            </svg>
          </span>
        </button>
      </div>

      <div className="vpn-orb-caption" role="status" aria-live="polite">
        <div key={captionKey} className="vpn-orb-caption-inner">
          <span className="vpn-orb-title">{primaryText}</span>
          <span className="vpn-orb-subtitle">{statusSubtitle}</span>
        </div>
      </div>
    </div>
  );
}
