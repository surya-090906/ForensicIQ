const paper = '#F6F2EA';
const raised = '#EDE7DA';
const ink = '#1C2330';
const muted = '#4A5366';
const accent = '#2A44D4';

const fragments = [
  { kind: 'receipt', start: [216, 150, -0.24], end: [248, 192, -0.04], w: 128, h: 194 },
  { kind: 'bank', start: [543, 270, 0.18], end: [463, 268, 0.04], w: 238, h: 168 },
  { kind: 'chat', start: [207, 422, -0.17], end: [204, 440, -0.08], w: 185, h: 128 },
  { kind: 'ip', start: [522, 477, 0.22], end: [493, 457, 0.09], w: 141, h: 66 },
] as const;

const lerp = (from: number, to: number, fraction: number) => from + (to - from) * fraction;
const phase = (value: number, from: number, to: number) => Math.min(1, Math.max(0, (value - from) / (to - from)));

export function evidenceScene(canvas: HTMLCanvasElement, unknown: string, staticLayout: boolean) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const ctx = context;
  let lastFrame: number[] = [];

  function line(x: number, y: number, width: number) {
    ctx.fillRect(x, y, width, 3);
  }

  function badge(x: number, y: number) {
    ctx.font = '600 15px "DM Sans", sans-serif';
    const width = ctx.measureText(unknown).width + 24;
    ctx.fillStyle = raised;
    ctx.fillRect(x, y, width, 28);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, 28);
    ctx.clip();
    ctx.strokeStyle = 'rgba(28,35,48,.12)';
    for (let offset = -28; offset < width; offset += 7) {
      ctx.beginPath();
      ctx.moveTo(x + offset, y + 28);
      ctx.lineTo(x + offset + 28, y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = muted;
    ctx.strokeRect(x, y, width, 28);
    ctx.fillStyle = ink;
    ctx.fillText(unknown, x + 12, y + 19);
  }

  function draw(progress: number, pointerX = 0, pointerY = 0, clock = 0) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const drift = 1 - phase(progress, 0, 0.48);
    const frame = [width, height, dpr, progress, pointerX * drift, pointerY * drift, clock * drift];
    if (frame.every((value, index) => value === lastFrame[index])) return;
    lastFrame = frame;
    const pixelsWide = Math.round(width * dpr);
    const pixelsHigh = Math.round(height * dpr);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
    }
    const split = !staticLayout && width >= 900;
    const artWidth = split ? width * 0.57 : width;
    const artHeight = staticLayout || split ? height * 0.92 : height * 0.49;
    const left = split ? width - artWidth : 0;
    const top = staticLayout || split ? (height - artHeight) / 2 : height - artHeight;
    const scale = Math.min(artWidth / 720, artHeight / 570);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(left + (artWidth - 720 * scale) / 2, top + (artHeight - 570 * scale) / 2);
    ctx.scale(scale, scale);

    ctx.fillStyle = 'rgba(28,35,48,.13)';
    for (let x = 80; x <= 640; x += 20) {
      for (let y = 50; y <= 530; y += 20) ctx.fillRect(x, y, 1.5, 1.5);
    }

    const alignment = phase(progress, 0.2, 0.58);
    const join = alignment < 0.5 ? 4 * alignment ** 3 : 1 - (-2 * alignment + 2) ** 3 / 2;
    const ports: [number, number][] = [];
    fragments.forEach(({ kind, start, end, w, h }, index) => {
      const x = lerp(start[0], end[0], join) + drift * (Math.sin(clock * 0.9 + index) * 7 + pointerX * 16);
      const y = lerp(start[1], end[1], join) + drift * (Math.cos(clock * 0.85 + index) * 8 + pointerY * 14);
      const angle = lerp(start[2], end[2], join) + drift * pointerX * (index % 2 ? 0.08 : -0.08);
      const portX = index === 0 ? w / 2 - 16 : -w / 2 + 17;
      const portY = index === 0 ? 36 : -25;
      if (index < 2) {
        ports.push([x + portX * Math.cos(angle) - portY * Math.sin(angle),
          y + portX * Math.sin(angle) + portY * Math.cos(angle)]);
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, kind === 'ip' ? 18 : 8);
      ctx.fillStyle = kind === 'chat' || kind === 'ip' ? raised : paper;
      ctx.shadowColor = 'rgba(28,35,48,.12)';
      ctx.shadowBlur = 30 * scale * dpr;
      ctx.shadowOffsetY = 12 * scale * dpr;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(28,35,48,.24)';
      ctx.stroke();

      const left = -w / 2 + 17;
      const top = -h / 2 + 23;
      ctx.fillStyle = muted;
      line(left, top, w * 0.26);
      ctx.fillStyle = 'rgba(28,35,48,.17)';
      const rows = kind === 'receipt' ? 6 : kind === 'ip' ? 1 : 4;
      for (let row = 0; row < rows; row++) {
        line(left, top + 17 + row * 17, w * (row % 2 ? 0.40 : 0.54));
        if (kind === 'bank') line(w / 2 - 56, top + 17 + row * 17, 32);
      }
      if (index < 2) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(portX, portY, 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (kind === 'chat') badge(left, h / 2 - 10);
      ctx.restore();
    });

    const thread = phase(progress, 0.54, 0.76);
    if (thread > 0) {
      const [start, end] = ports;
      const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([length, length]);
      ctx.lineDashOffset = length * (1 - thread);
      ctx.beginPath();
      ctx.moveTo(...start);
      ctx.lineTo(...end);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const seal = phase(progress, 0.8, 0.95);
    if (seal > 0) {
      const press = seal < 0.75 ? lerp(1.18, 0.96, seal / 0.75) : lerp(0.96, 1, (seal - 0.75) / 0.25);
      ctx.save();
      ctx.translate(385, 331);
      ctx.scale(press, press);
      ctx.globalAlpha = Math.min(1, seal * 3);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(0, 0, 39, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = paper;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 31, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [x, y, x2, y2] of [[-5, -13, -9, 13], [9, -13, 5, 13], [-13, -5, 13, -5], [-13, 5, 13, 5]]) {
        ctx.moveTo(x, y);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  return draw;
}
