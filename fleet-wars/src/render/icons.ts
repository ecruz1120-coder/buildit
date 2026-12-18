import { CanvasTexture, LinearFilter, SRGBColorSpace, Texture } from 'three';
import type { FrontTypeId } from '../data/types';

/**
 * Strategic-map icons for the front types, drawn once to canvas. They are white on transparent
 * and tinted per owner by the sprite material.
 */
const SIZE = 128;

function canvas(draw: (g: CanvasRenderingContext2D) => void): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  g.translate(SIZE / 2, SIZE / 2);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  return t;
}

const poly = (g: CanvasRenderingContext2D, n: number, r: number, rot = 0) => {
  g.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
  }
  g.closePath();
};

const drawers: Record<FrontTypeId, (g: CanvasRenderingContext2D) => void> = {
  fortress: (g) => {
    g.lineWidth = 6;
    poly(g, 6, 44, Math.PI / 6);
    g.stroke();
    g.lineWidth = 4;
    poly(g, 4, 20, 0);
    g.stroke();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i / 6) * Math.PI * 2;
      g.beginPath();
      g.arc(Math.cos(a) * 44, Math.sin(a) * 44, 5, 0, Math.PI * 2);
      g.fill();
    }
  },
  listening_post: (g) => {
    g.lineWidth = 5;
    g.beginPath();
    g.arc(0, 0, 8, 0, Math.PI * 2);
    g.fill();
    for (const r of [22, 36, 50]) {
      g.beginPath();
      g.arc(0, 0, r, -Math.PI * 0.8, -Math.PI * 0.2);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, r, Math.PI * 0.2, Math.PI * 0.8);
      g.stroke();
    }
  },
  shipyard_site: (g) => {
    g.lineWidth = 5;
    g.beginPath();
    g.arc(0, 0, 30, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 6;
    for (let i = 0; i < 4; i++) {
      g.save();
      g.rotate((i * Math.PI) / 2 + Math.PI / 4);
      g.beginPath();
      g.moveTo(36, -12);
      g.lineTo(50, -12);
      g.lineTo(50, 12);
      g.lineTo(36, 12);
      g.stroke();
      g.restore();
    }
    g.beginPath();
    g.moveTo(-14, 0);
    g.lineTo(14, 0);
    g.moveTo(0, -14);
    g.lineTo(0, 14);
    g.stroke();
  },
  resource_field: (g) => {
    g.lineWidth = 4;
    const rocks: [number, number, number, number][] = [
      [-16, -10, 17, 0.3], [18, -16, 12, 1.1], [10, 18, 14, 0.7], [-20, 22, 9, 2.0], [30, 10, 7, 0.4], [-34, -26, 6, 1.4],
    ];
    for (const [x, y, r, rot] of rocks) {
      g.save();
      g.translate(x, y);
      poly(g, 5, r, rot);
      g.globalAlpha = 0.35;
      g.fill();
      g.globalAlpha = 1;
      g.stroke();
      g.restore();
    }
    g.lineWidth = 3;
    g.setLineDash([6, 7]);
    g.beginPath();
    g.arc(0, 0, 50, 0, Math.PI * 2);
    g.stroke();
  },
  nebula: (g) => {
    g.lineWidth = 5;
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const a = t * Math.PI * 1.6 + (k * Math.PI * 2) / 3;
        const r = 8 + t * 40;
        g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
      }
      g.stroke();
    }
  },
  debris_field: (g) => {
    g.lineWidth = 4;
    const shards: [number, number, number][] = [
      [-24, -14, 0.4], [14, -26, 2.2], [26, 8, 1.2], [-8, 22, 3.0], [-32, 18, 5.1], [8, 0, 0.9], [34, -18, 4.0],
    ];
    for (const [x, y, rot] of shards) {
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      g.beginPath();
      g.moveTo(-10, -3);
      g.lineTo(9, -6);
      g.lineTo(4, 6);
      g.closePath();
      g.stroke();
      g.restore();
    }
    g.lineWidth = 3;
    g.setLineDash([3, 9]);
    g.beginPath();
    g.arc(0, 0, 50, 0, Math.PI * 2);
    g.stroke();
  },
  nebula_debris: (g) => {
    drawers.nebula(g);
    g.lineWidth = 4;
    for (const [x, y, rot] of [[-40, -8, 0.4], [38, 14, 2.2], [6, -44, 1.2], [-10, 42, 3.0]] as [number, number, number][]) {
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      g.beginPath();
      g.moveTo(-8, -3);
      g.lineTo(8, -5);
      g.lineTo(3, 6);
      g.closePath();
      g.stroke();
      g.restore();
    }
  },
};

const cache = new Map<string, Texture>();

export function typeIcon(type: FrontTypeId): Texture {
  if (!cache.has(type)) cache.set(type, canvas(drawers[type]));
  return cache.get(type)!;
}

/** Corner brackets drawn around key fronts. */
export function keyBrackets(): Texture {
  if (!cache.has('key')) {
    cache.set('key', canvas((g) => {
      g.lineWidth = 5;
      for (let i = 0; i < 4; i++) {
        g.save();
        g.rotate((i * Math.PI) / 2);
        g.beginPath();
        g.moveTo(-58, -38);
        g.lineTo(-58, -58);
        g.lineTo(-38, -58);
        g.stroke();
        g.restore();
      }
    }));
  }
  return cache.get('key')!;
}

/** Rotating selection reticle. */
export function reticle(): Texture {
  if (!cache.has('reticle')) {
    cache.set('reticle', canvas((g) => {
      g.lineWidth = 4;
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.arc(0, 0, 58, (i * Math.PI * 2) / 3 + 0.2, ((i + 1) * Math.PI * 2) / 3 - 0.2);
        g.stroke();
      }
      g.lineWidth = 3;
      for (let i = 0; i < 4; i++) {
        g.save();
        g.rotate((i * Math.PI) / 2);
        g.beginPath();
        g.moveTo(0, -62);
        g.lineTo(0, -50);
        g.stroke();
        g.restore();
      }
    }));
  }
  return cache.get('reticle')!;
}

/** Soft round glow used for stars. */
export function glow(): Texture {
  if (!cache.has('glow')) {
    cache.set('glow', canvas((g) => {
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, SIZE / 2);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.08, 'rgba(255,255,255,0.9)');
      grad.addColorStop(0.22, 'rgba(255,255,255,0.28)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.06)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(-SIZE / 2, -SIZE / 2, SIZE, SIZE);
    }));
  }
  return cache.get('glow')!;
}

/** Flat ring that marks where a drop line meets the reference plane. */
export function footRing(): Texture {
  if (!cache.has('foot')) {
    cache.set('foot', canvas((g) => {
      g.lineWidth = 6;
      g.beginPath();
      g.arc(0, 0, 40, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, 6, 0, Math.PI * 2);
      g.fill();
    }));
  }
  return cache.get('foot')!;
}
