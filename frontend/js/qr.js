// QR codes drawn in the browser, so the text inside them goes to no outside service.
import qrcode from '../vendor/qrcode.mjs';

const QUIET = 4;

function modules(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const dark = [];
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) dark.push([c + QUIET, r + QUIET]);
  return { size: n + QUIET * 2, dark };
}

export function qrSvg(text, label) {
  const { size, dark } = modules(text);
  const NS = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const svg = make('svg', { viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges' });
  svg.append(make('rect', { width: '100%', height: '100%', class: 'qr-bg' }), make('path', { d: dark.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join(''), class: 'qr-fg' }));
  return svg;
}

// A large PNG for downloading. Colours come from the same tokens as the on-screen code.
export function qrPng(text, pixels = 1024) {
  const { size, dark } = modules(text);
  const scale = Math.floor(pixels / size);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * scale;
  const ctx = canvas.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  ctx.fillStyle = css.getPropertyValue('--white').trim();
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = css.getPropertyValue('--ink').trim();
  for (const [x, y] of dark) ctx.fillRect(x * scale, y * scale, scale, scale);
  return canvas.toDataURL('image/png');
}
