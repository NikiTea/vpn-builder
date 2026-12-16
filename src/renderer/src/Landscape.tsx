import React from 'react';

// Sample the same surface in both directions so the grid follows the ridges.
function point(i: number, j: number) {
  const x = i * 6 + j * 1.8;
  const peak = (center: number, width: number) => Math.exp(-(((x - center) / width) ** 2));
  const back = 154 - 58 * peak(160, 58) - 87 * peak(384, 78) - 12 * Math.cos(x / 47);
  const front = 258 - 66 * peak(295, 59) + 18 * Math.sin(x / 54);
  const y = back + (front - back) * j / 30;
  return x.toFixed(1) + ',' + y.toFixed(1);
}

function lines(count: number, length: number, transpose = false) {
  return Array.from({ length: count }, (_, a) =>
    'M' + Array.from({ length }, (_, b) => transpose ? point(a,b) : point(b,a)).join(' ')
  ).join('');
}

const mesh = lines(34, 69) + lines(69, 34, true);
const ridge = lines(1, 69) + 'L410 210H0Z';

export function Landscape() {
  return (
    <svg className="art" viewBox="0 0 400 190" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <circle cx="272" cy="93" r="60" fill="#ff622e" />
      <path d={ridge} fill="#fcfaf5" />
      <path d={mesh} stroke="#393933" strokeWidth=".65" fill="none" />
    </svg>
  );
}
