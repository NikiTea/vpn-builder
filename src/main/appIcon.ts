export type AppIconStatus = 'connected' | 'reconnecting' | 'disconnected';

const STATUS_DOT_COLORS: Record<Exclude<AppIconStatus, 'disconnected'>, [number, number, number]> = {
  connected: [34, 197, 94], // #22c55e vibrant green
  reconnecting: [245, 158, 11], // #f59e0b amber
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Signed distance to a rounded rectangle centered at (0, 0) with half-size (hx, hy) and corner radius r.
 */
function sdRoundedBox(x: number, y: number, hx: number, hy: number, r: number): number {
  const qx = Math.abs(x) - (hx - r);
  const qy = Math.abs(y) - (hy - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * Distance to a line segment from (ax, ay) to (bx, by).
 */
function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/**
 * Signed distance to a crisp modern shield silhouette in normalized [-1, 1] coordinates.
 */
function sdShield(nx: number, ny: number): number {
  const ax = Math.abs(nx);
  const topY = -0.52 + 0.14 * ax * ax;
  const topDist = topY - ny;
  const t = clamp01((ny + 0.04) / 0.66);
  const halfW = ny <= -0.04 ? lerp(0.52, 0.49, clamp01((ny + 0.52) / 0.48)) : 0.49 * Math.pow(1 - t, 0.72);
  const sideDist = ax - halfW;
  const bottomDist = ny - 0.62;
  // Smooth corner rounding at top shoulders
  const d = Math.max(topDist, sideDist, bottomDist);
  if (topDist > -0.10 && sideDist > -0.10) {
    const ox = Math.max(sideDist + 0.08, 0);
    const oy = Math.max(topDist + 0.08, 0);
    return Math.hypot(ox, oy) - 0.08;
  }
  return d;
}

/**
 * Renders the new VPN Builder app icon into a 32-bit RGBA (or premultiplied BGRA) buffer.
 * Includes a Hiddify-style status indicator dot in the top-right corner when connected/reconnecting
 * (and a subtle muted dot when disconnected if showDisconnectedDot is true).
 */
export function renderAppIconPixels(
  size: number,
  options: {
    status?: AppIconStatus;
    format?: 'rgba' | 'bgra-premultiplied';
    showDisconnectedDot?: boolean;
  } = {}
): Buffer {
  const status = options.status ?? 'disconnected';
  const format = options.format ?? 'bgra-premultiplied';
  const showDisconnectedDot = options.showDisconnectedDot ?? false;
  const buf = Buffer.alloc(size * size * 4);
  const aa = 2.0 / size;

  // Top-right Hiddify-style status badge geometry (normalized [-1, 1])
  // Slightly larger green dot with a much thinner dark ring
  const hasBadge = status !== 'disconnected' || showDisconnectedDot;
  const dotCx = 0.65;
  const dotCy = -0.65;
  const dotR = size <= 20 ? 0.33 : 0.29;
  const dotRingR = dotR + (size <= 20 ? 0.055 : 0.042);

  for (let py = 0; py < size; py++) {
    const ny = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const nx = ((px + 0.5) / size) * 2 - 1;

      // 1. Base squircle background: deep dark obsidian with a subtle cool-blue tint and slightly rounder corners
      const boxDist = sdRoundedBox(nx, ny, 0.90, 0.90, 0.44);
      let a = clamp01(0.5 - boxDist / aa);
      const gradT = clamp01((-ny * 0.75 + nx * 0.25 + 1.0) / 2.0);
      let r = lerp(11, 24, gradT);
      let g = lerp(16, 40, gradT);
      let b = lerp(30, 74, gradT);

      // Subtle cool cyan-blue radial glow behind the center shield
      const centerGlow = Math.max(0, 1 - Math.hypot(nx, ny + 0.04) / 0.88);
      const glow2 = centerGlow * centerGlow;
      r = lerp(r, 34, glow2 * 0.34);
      g = lerp(g, 165, glow2 * 0.36);
      b = lerp(b, 240, glow2 * 0.48);

      // Crisp subtle metallic glass border
      if (boxDist < 0 && boxDist > -0.055) {
        const rim = clamp01(1 - Math.abs(boxDist + 0.025) / 0.028);
        const topHighlight = clamp01((-ny + 0.6) / 1.4);
        r = lerp(r, 180, rim * (0.14 + 0.20 * topHighlight));
        g = lerp(g, 210, rim * (0.16 + 0.22 * topHighlight));
        b = lerp(b, 245, rim * (0.20 + 0.24 * topHighlight));
      }

      // 2. Crisp luminous silver-white shield + deep obsidian V-chevron cutout inside
      const shieldD = sdShield(nx, ny);
      const shieldMask = clamp01(0.5 - shieldD / (aa * 1.15));
      if (shieldMask > 0) {
        const vLeft = distToSegment(nx, ny, -0.23, -0.17, 0.0, 0.22);
        const vRight = distToSegment(nx, ny, 0.0, 0.22, 0.23, -0.17);
        const vDist = Math.min(vLeft, vRight);
        const vStroke = size <= 20 ? 0.115 : 0.092;
        const vCut = clamp01(0.5 - (vDist - vStroke) / (aa * 1.1));

        const sgT = clamp01((ny + 0.52) / 1.15);
        const sr = lerp(252, 206, sgT);
        const sg = lerp(254, 224, sgT);
        const sb = lerp(255, 246, sgT);

        const cr = lerp(sr, 13, vCut * 0.94);
        const cg = lerp(sg, 20, vCut * 0.94);
        const cb = lerp(sb, 34, vCut * 0.94);

        r = lerp(r, cr, shieldMask);
        g = lerp(g, cg, shieldMask);
        b = lerp(b, cb, shieldMask);
      }

      // 3. Hiddify-style top-right status dot with crisp dark halo
      if (hasBadge) {
        const dDot = Math.hypot(nx - dotCx, ny - dotCy);
        if (dDot < dotRingR + aa) {
          const haloMask = clamp01(0.5 - (dDot - dotRingR) / aa);
          // Dark cutout ring so dot pops clearly over the icon & taskbar
          r = lerp(r, 9, haloMask);
          g = lerp(g, 14, haloMask);
          b = lerp(b, 26, haloMask);
          a = Math.max(a, haloMask);

          const fillMask = clamp01(0.5 - (dDot - dotR) / aa);
          if (fillMask > 0) {
            const [dr, dg, db] =
              status === 'disconnected' ? [148, 163, 184] : STATUS_DOT_COLORS[status];
            r = lerp(r, dr, fillMask);
            g = lerp(g, dg, fillMask);
            b = lerp(b, db, fillMask);
            a = Math.max(a, fillMask);
          }
        }
      }

      const off = (py * size + px) * 4;
      const alphaByte = Math.round(clamp01(a) * 255);
      if (format === 'rgba') {
        buf[off] = Math.round(r);
        buf[off + 1] = Math.round(g);
        buf[off + 2] = Math.round(b);
        buf[off + 3] = alphaByte;
      } else {
        // Electron nativeImage.createFromBitmap expects premultiplied BGRA on Windows/Linux
        buf[off] = Math.round((b * alphaByte) / 255);
        buf[off + 1] = Math.round((g * alphaByte) / 255);
        buf[off + 2] = Math.round((r * alphaByte) / 255);
        buf[off + 3] = alphaByte;
      }
    }
  }

  return buf;
}

/**
 * Overlays a Hiddify-style top-right status indicator dot (slightly larger dot, thin dark ring)
 * directly onto an existing 32-bit premultiplied BGRA bitmap buffer of the app icon.
 */
export function overlayStatusDotOnBgra(bgra: Buffer, size: number, status: AppIconStatus): Buffer {
  if (status === 'disconnected') return bgra;
  const out = Buffer.from(bgra);
  const aa = 2.0 / size;
  const dotCx = 0.65;
  const dotCy = -0.65;
  const dotR = size <= 20 ? 0.33 : 0.29;
  const dotRingR = dotR + (size <= 20 ? 0.055 : 0.042);
  const [dr, dg, db] = STATUS_DOT_COLORS[status];

  for (let py = 0; py < size; py++) {
    const ny = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const nx = ((px + 0.5) / size) * 2 - 1;
      const dDot = Math.hypot(nx - dotCx, ny - dotCy);
      if (dDot >= dotRingR + aa) continue;

      const off = (py * size + px) * 4;
      const baseA = out[off + 3] / 255;
      let r = baseA > 0 ? out[off + 2] / baseA : 0;
      let g = baseA > 0 ? out[off + 1] / baseA : 0;
      let b = baseA > 0 ? out[off] / baseA : 0;
      let a = baseA;

      const haloMask = clamp01(0.5 - (dDot - dotRingR) / aa);
      if (haloMask > 0) {
        r = lerp(r, 9, haloMask);
        g = lerp(g, 14, haloMask);
        b = lerp(b, 24, haloMask);
        a = Math.max(a, haloMask);
      }

      const fillMask = clamp01(0.5 - (dDot - dotR) / aa);
      if (fillMask > 0) {
        r = lerp(r, dr, fillMask);
        g = lerp(g, dg, fillMask);
        b = lerp(b, db, fillMask);
        a = Math.max(a, fillMask);
      }

      const alphaByte = Math.round(clamp01(a) * 255);
      out[off] = Math.round((b * alphaByte) / 255);
      out[off + 1] = Math.round((g * alphaByte) / 255);
      out[off + 2] = Math.round((r * alphaByte) / 255);
      out[off + 3] = alphaByte;
    }
  }
  return out;
}
