// Original Janus compass character, drawn without external artwork.
export type BotActivity = 'idle' | 'listening' | 'thinking' | 'sleeping' | 'scanning' | 'focused';

function traceBody(ctx: CanvasRenderingContext2D, s = 1) {
 ctx.beginPath();
 ctx.moveTo(-7.5 * s, -50 * s);
 ctx.quadraticCurveTo(0, -56 * s, 7.5 * s, -50 * s);
 ctx.lineTo(44 * s, -20.8 * s);
 ctx.quadraticCurveTo(54 * s, -12.8 * s, 54 * s, 4 * s);
 ctx.quadraticCurveTo(54 * s, 17.33 * s, 44 * s, 24 * s);
 ctx.lineTo(7.5 * s, 48.33 * s);
 ctx.quadraticCurveTo(0, 53.33 * s, -7.5 * s, 48.33 * s);
 ctx.lineTo(-44 * s, 24 * s);
 ctx.quadraticCurveTo(-54 * s, 17.33 * s, -54 * s, 4 * s);
 ctx.quadraticCurveTo(-54 * s, -12.8 * s, -44 * s, -20.8 * s);
 ctx.closePath();
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
 const inner = r * 0.36;
 ctx.beginPath();
 ctx.moveTo(cx, cy - r);
 ctx.quadraticCurveTo(cx + inner * 0.4, cy - inner * 0.4, cx + r, cy);
 ctx.quadraticCurveTo(cx + inner * 0.4, cy + inner * 0.4, cx, cy + r);
 ctx.quadraticCurveTo(cx - inner * 0.4, cy + inner * 0.4, cx - r, cy);
 ctx.quadraticCurveTo(cx - inner * 0.4, cy - inner * 0.4, cx, cy - r);
 ctx.closePath();
 ctx.fill();
}

function drawHeart(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number) {
 ctx.beginPath();
 ctx.moveTo(cx, cy + s * 0.72);
 ctx.bezierCurveTo(cx - s * 1.15, cy + s * 0.12, cx - s * 1.05, cy - s * 0.85, cx, cy - s * 0.25);
 ctx.bezierCurveTo(cx + s * 1.05, cy - s * 0.85, cx + s * 1.15, cy + s * 0.12, cx, cy + s * 0.72);
 ctx.closePath();
 ctx.fill();
}

function drawSpiral(ctx: CanvasRenderingContext2D, cx: number, cy: number, spin: number, maxR: number) {
 ctx.beginPath();
 const steps = 28;
 for (let i = 0; i <= steps; i++) {
  const frac = i / steps;
  const angle = spin + frac * Math.PI * 3.8;
  const r = frac * maxR;
  const px = cx + Math.cos(angle) * r;
  const py = cy + Math.sin(angle) * r;
  if (i === 0) ctx.moveTo(px, py);
  else ctx.lineTo(px, py);
 }
 ctx.stroke();
}

export class BotEngine {
 lookX = 0;
 lookY = 0;
 private time = 0;
 private reaction = 0;
 private expression = '';
 private activity: BotActivity = 'idle';

 update(dt: number) {
  this.time += Math.min(dt, 0.1);
  this.reaction = Math.max(0, this.reaction - dt);
 }

 triggerEmote(name: string) {
  this.expression = name;
  this.reaction = ['respond', 'dizzy', 'proud', 'idea', 'scanning'].includes(name) ? 2.4 : 1.5;
 }

 setActivity(activity: BotActivity) {
  this.activity = activity;
 }

 getActivity(): BotActivity {
  return this.activity;
 }

 greet() {
  this.triggerEmote('wave');
  this.reaction = 2.4;
 }

 slap() {
  this.triggerEmote('surprised');
 }

 draw(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const t = this.time;
  const scale = Math.min(width, height) / 160;
  const react = this.reaction > 0;

  // Persistent activities (also previewable via triggerEmote)
  const thinking = this.activity === 'thinking';
  const listening = this.activity === 'listening';
  const sleeping = this.activity === 'sleeping' || (react && this.expression === 'sleeping');
  const scanning = this.activity === 'scanning' || (react && this.expression === 'scanning');
  const focused = this.activity === 'focused' || (react && this.expression === 'focused');

  // Expressive emotes
  const responding = react && this.expression === 'respond';
  const waving = react && this.expression === 'wave';
  const celebrating = react && this.expression === 'celebrate';
  const loving = react && this.expression === 'love';
  const curious = thinking || (react && ['curious', 'thinking'].includes(this.expression));
  const surprised = react && this.expression === 'surprised';
  const concerned = react && this.expression === 'concerned';
  const winking = react && this.expression === 'wink';
  const dizzy = react && this.expression === 'dizzy';
  const annoyed = react && this.expression === 'annoyed';
  const shy = react && this.expression === 'shy';
  const proud = react && this.expression === 'proud';
  const idea = react && this.expression === 'idea';
  const glitch = react && this.expression === 'glitch';
  const happy = react && ['happy', 'wave', 'celebrate', 'respond'].includes(this.expression);

  const lx = sleeping ? 0 : shy ? 0.45 : Math.max(-1, Math.min(1, this.lookX));
  const ly = sleeping ? 0.25 : shy ? 0.45 : Math.max(-1, Math.min(1, this.lookY));
  const vx = lx * 2.2;
  const vy = ly * 1.8;
  const fx = lx * 6.5;
  const fy = ly * 5.0;

  // Dynamic body motion per state
  const swayX = reduced
   ? 0
   : dizzy
    ? Math.sin(t * 7.2) * 4.0
    : annoyed
     ? Math.sin(t * 34) * 2.1
     : glitch
      ? (Math.sin(t * 47) > 0.35 ? 3.0 : Math.sin(t * 31) < -0.45 ? -2.6 : 0)
      : 0;

  const bob = reduced
   ? (sleeping ? 3.5 : idea ? -2.5 : proud ? -2.0 : 0)
   : sleeping
    ? 3.5 + Math.sin(t * 1.1) * 1.2
    : idea
     ? -3.5 - Math.abs(Math.sin(t * 5.2)) * 3.0
     : proud
      ? -2.2 + Math.sin(t * 2.2) * 1.6
      : focused
       ? Math.sin(t * 1.4) * 1.1
       : Math.sin(t * 1.9) * 2.6 + (celebrating ? -Math.abs(Math.sin(t * 7)) * 3.8 : 0);

  const tilt = reduced
   ? (sleeping ? 0.08 : dizzy ? 0.1 : shy ? -0.06 : proud ? -0.04 : 0)
   : sleeping
    ? 0.08 + Math.sin(t * 0.9) * 0.025
    : dizzy
     ? Math.sin(t * 6.2) * 0.16
     : annoyed
      ? Math.sin(t * 26) * 0.05
      : shy
       ? -0.065 + Math.sin(t * 2.4) * 0.02
       : proud
        ? -0.045 + Math.sin(t * 1.8) * 0.02
        : thinking
         ? Math.sin(t * 2) * 0.065
         : curious && !thinking
          ? -0.075
          : listening
           ? Math.sin(t * 2.5) * 0.04
           : focused
            ? Math.sin(t * 0.8) * 0.012
            : Math.sin(t * 0.9) * 0.03;

  const breathScale = sleeping && !reduced ? Math.sin(t * 1.1) * 0.022 : 0;
  const sx = shy ? 1.04 : proud ? 0.975 : 1 + breathScale;
  const sy = shy ? 0.955 : proud ? 1.04 : 1 - breathScale * 0.8;

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(80, 80);

  // Grounded contact shadow: anchored to the floor and inversely responsive to float height.
  ctx.fillStyle = 'rgba(18, 46, 70, 0.10)';
  ctx.beginPath();
  ctx.ellipse(swayX * 0.45, 58, 35 - bob * 0.85, 5.2 - bob * 0.12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(14, 38, 60, 0.14)';
  ctx.beginPath();
  ctx.ellipse(swayX * 0.45, 58, 20 - bob * 0.5, 2.7 - bob * 0.06, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.translate(swayX, bob);

  // Ambient activity rings / compass overlays behind the shell.
  if (thinking || listening || responding || scanning || focused) {
   ctx.save();
   const pulse = reduced ? 0 : Math.sin(t * 3.2);
   if (scanning) {
    const rot = reduced ? 0 : t * 0.85;
    ctx.strokeStyle = 'rgba(104, 206, 210, 0.42)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, -1, 61, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
     const a = rot + (i * Math.PI) / 4;
     const cardinal = i % 2 === 0;
     const r0 = cardinal ? 57 : 59.5;
     const r1 = cardinal ? 67 : 64;
     ctx.strokeStyle = cardinal ? 'rgba(106, 212, 214, 0.82)' : 'rgba(116, 198, 214, 0.45)';
     ctx.lineWidth = cardinal ? 2.2 : 1.4;
     ctx.beginPath();
     ctx.moveTo(Math.cos(a) * r0, -1 + Math.sin(a) * r0);
     ctx.lineTo(Math.cos(a) * r1, -1 + Math.sin(a) * r1);
     ctx.stroke();
    }
   } else if (focused) {
    const pad = reduced ? 0 : Math.sin(t * 2.4) * 1.4;
    const bx = 57 + pad;
    const by = 54 + pad;
    const len = 11;
    ctx.strokeStyle = 'rgba(92, 178, 198, 0.65)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as [number, number][]) {
     ctx.beginPath();
     ctx.moveTo(dx * bx, dy * (by - len));
     ctx.lineTo(dx * bx, dy * by);
     ctx.lineTo(dx * (bx - len), dy * by);
     ctx.stroke();
    }
   } else if (listening) {
    ctx.strokeStyle = 'rgba(110, 206, 208, 0.42)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, -1, 60 + pulse * 2.5, 57 + pulse * 2.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(122, 214, 212, 0.18)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.ellipse(0, -1, 66 + pulse * 4, 63 + pulse * 4, 0, 0, Math.PI * 2);
    ctx.stroke();
   } else {
    ctx.strokeStyle = thinking ? 'rgba(104, 178, 206, 0.48)' : 'rgba(126, 216, 214, 0.45)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, -1, 62 + pulse * 1.8, 59 + pulse * 1.4, 0, 0, Math.PI * 2);
    ctx.stroke();
   }
   if (thinking) {
    const radii = [3.5, 2.6, 1.9];
    const alphas = [0.95, 0.72, 0.48];
    for (let i = 0; i < 3; i++) {
     const a = (reduced ? -0.9 : t * 1.55) - i * 0.36;
     const ox = Math.cos(a) * 62;
     const oy = -1 + Math.sin(a) * 59;
     ctx.fillStyle = `rgba(155, 232, 232, ${alphas[i] * 0.32})`;
     ctx.beginPath();
     ctx.arc(ox, oy, radii[i] + 2.4, 0, Math.PI * 2);
     ctx.fill();
     ctx.fillStyle = `rgba(176, 240, 240, ${alphas[i]})`;
     ctx.beginPath();
     ctx.arc(ox, oy, radii[i], 0, Math.PI * 2);
     ctx.fill();
    }
   }
   ctx.restore();
  }

  ctx.rotate(tilt);
  ctx.scale(sx, sy);

  // Sculpted G1-smooth compass shell with multi-layer directional shading.
  const bodyGrad = ctx.createLinearGradient(-46, -50, 44, 48);
  bodyGrad.addColorStop(0, annoyed ? '#5a7899' : '#5082ab');
  bodyGrad.addColorStop(0.48, '#28547a');
  bodyGrad.addColorStop(1, '#103250');
  traceBody(ctx, 1);
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  ctx.save();
  traceBody(ctx, 1);
  ctx.clip();

  // Subtle faceted upper crown plane for precision-compass depth.
  const crownGrad = ctx.createLinearGradient(0, -54, 0, -14);
  crownGrad.addColorStop(0, 'rgba(218, 248, 252, 0.18)');
  crownGrad.addColorStop(1, 'rgba(218, 248, 252, 0)');
  ctx.fillStyle = crownGrad;
  ctx.beginPath();
  ctx.moveTo(0, -56);
  ctx.lineTo(48, -18);
  ctx.lineTo(0, -13);
  ctx.lineTo(-48, -18);
  ctx.closePath();
  ctx.fill();

  // Upper-left key light sheen.
  const sheenGrad = ctx.createLinearGradient(-52, -42, 12, 10);
  sheenGrad.addColorStop(0, 'rgba(205, 244, 250, 0.24)');
  sheenGrad.addColorStop(1, 'rgba(205, 244, 250, 0)');
  ctx.fillStyle = sheenGrad;
  ctx.fillRect(-56, -56, 112, 112);

  // Diagonal metallic gleam sweep on proud state.
  if (proud) {
   const sweep = reduced ? -10 : ((t * 95) % 160) - 80;
   const gleam = ctx.createLinearGradient(sweep - 18, -56, sweep + 18, 56);
   gleam.addColorStop(0, 'rgba(255, 252, 224, 0)');
   gleam.addColorStop(0.5, 'rgba(255, 252, 224, 0.28)');
   gleam.addColorStop(1, 'rgba(255, 252, 224, 0)');
   ctx.fillStyle = gleam;
   ctx.fillRect(-56, -56, 112, 112);
  }

  // Lower-right bounce light (warmer coral on annoyed, cyan otherwise).
  const bounceGrad = ctx.createLinearGradient(22, 54, 4, 16);
  bounceGrad.addColorStop(0, annoyed ? 'rgba(238, 134, 112, 0.26)' : 'rgba(122, 218, 218, 0.26)');
  bounceGrad.addColorStop(1, annoyed ? 'rgba(238, 134, 112, 0)' : 'rgba(122, 218, 218, 0)');
  ctx.fillStyle = bounceGrad;
  ctx.fillRect(-56, -56, 112, 112);

  // Crisp inner rim highlight.
  const rimGrad = ctx.createLinearGradient(0, -52, 0, 50);
  rimGrad.addColorStop(0, 'rgba(220, 248, 252, 0.40)');
  rimGrad.addColorStop(0.55, 'rgba(148, 214, 226, 0.08)');
  rimGrad.addColorStop(1, 'rgba(130, 220, 222, 0.22)');
  traceBody(ctx, 0.945);
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.restore();

  // Clean outer shell contour.
  traceBody(ctx, 1);
  ctx.strokeStyle = '#183a57';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Waving compass hand.
  if (waving && !reduced) {
   ctx.save();
   ctx.translate(51, -2);
   ctx.rotate(Math.sin(t * 15) * 0.34);
   ctx.strokeStyle = '#4e8ca8';
   ctx.lineWidth = 6.5;
   ctx.lineCap = 'round';
   ctx.beginPath();
   ctx.moveTo(0, 14);
   ctx.lineTo(12, -5);
   ctx.stroke();
   const handGrad = ctx.createLinearGradient(6, -20, 18, -2);
   handGrad.addColorStop(0, '#dcfaf6');
   handGrad.addColorStop(1, '#8fdad5');
   ctx.fillStyle = handGrad;
   ctx.strokeStyle = '#2b5e7c';
   ctx.lineWidth = 1.6;
   ctx.beginPath();
   ctx.ellipse(12, -11, 7, 9.5, 0.15, 0, Math.PI * 2);
   ctx.fill();
   ctx.stroke();
   ctx.restore();
  }

  // Faceted forehead compass crystal with state-aware color and glow.
  const gx = lx * 1.4;
  const gy = -34.5 + ly * 0.9;
  const gemGlow = sleeping
   ? (reduced ? 0.14 : 0.14 + Math.sin(t * 1.1) * 0.05)
   : (thinking || listening || responding || scanning || idea || proud)
    ? (reduced ? 0.56 : 0.44 + Math.sin(t * 4.8) * 0.2)
    : 0.24;

  const warmGem = annoyed || glitch;
  const goldGem = idea || proud;
  ctx.fillStyle = warmGem
   ? `rgba(244, 140, 114, ${gemGlow * 0.55})`
   : goldGem
    ? `rgba(252, 224, 142, ${gemGlow * 0.52})`
    : `rgba(156, 234, 230, ${gemGlow * 0.45})`;
  ctx.beginPath();
  ctx.moveTo(gx, gy - 14);
  ctx.lineTo(gx + 13.5, gy - 1);
  ctx.lineTo(gx, gy + 11.5);
  ctx.lineTo(gx - 13.5, gy - 1);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(7, 30, 48, 0.50)';
  ctx.beginPath();
  ctx.moveTo(gx, gy - 11.4);
  ctx.lineTo(gx + 10.6, gy - 1);
  ctx.lineTo(gx, gy + 9.2);
  ctx.lineTo(gx - 10.6, gy - 1);
  ctx.closePath();
  ctx.fill();

  const leftGem = ctx.createLinearGradient(gx - 8, gy - 10, gx, gy + 8);
  leftGem.addColorStop(0, warmGem ? '#ffe8df' : goldGem ? '#fff9dc' : '#e8fffd');
  leftGem.addColorStop(1, warmGem ? '#f4a288' : goldGem ? '#f5d47a' : '#9de7e2');
  ctx.fillStyle = leftGem;
  ctx.beginPath();
  ctx.moveTo(gx, gy - 10);
  ctx.lineTo(gx, gy + 7.8);
  ctx.lineTo(gx - 8.8, gy - 1);
  ctx.closePath();
  ctx.fill();

  const rightGem = ctx.createLinearGradient(gx, gy - 10, gx + 8, gy + 8);
  rightGem.addColorStop(0, warmGem ? '#eb8a6e' : goldGem ? '#e7be62' : '#8ddbd6');
  rightGem.addColorStop(1, warmGem ? '#c45848' : goldGem ? '#c3903e' : '#4ea9b3');
  ctx.fillStyle = rightGem;
  ctx.beginPath();
  ctx.moveTo(gx, gy - 10);
  ctx.lineTo(gx + 8.8, gy - 1);
  ctx.lineTo(gx, gy + 7.8);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
  ctx.beginPath();
  ctx.moveTo(gx, gy - 9.4);
  ctx.lineTo(gx + 3.4, gy - 2.4);
  ctx.lineTo(gx - 3.4, gy - 2.4);
  ctx.closePath();
  ctx.fill();

  // Recessed curved glass visor with subtle 3D parallax.
  const visorX = -39 + vx;
  const visorY = -18 + vy;
  const bezelGrad = ctx.createLinearGradient(0, visorY - 1, 0, visorY + 46);
  bezelGrad.addColorStop(0, '#102e47');
  bezelGrad.addColorStop(1, '#4f85aa');
  ctx.strokeStyle = bezelGrad;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.roundRect(visorX - 0.5, visorY - 0.5, 79, 46, 17.5);
  ctx.stroke();

  const screenGrad = ctx.createLinearGradient(0, visorY, 0, visorY + 45);
  screenGrad.addColorStop(0, '#0b3756');
  screenGrad.addColorStop(0.55, '#06243b');
  screenGrad.addColorStop(1, '#041a2b');
  ctx.fillStyle = screenGrad;
  ctx.beginPath();
  ctx.roundRect(visorX, visorY, 78, 45, 17);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(visorX, visorY, 78, 45, 17);
  ctx.clip();

  // Curved glass reflection sweep on upper-left of visor.
  const glassGrad = ctx.createLinearGradient(visorX, visorY, visorX + 34, visorY + 26);
  glassGrad.addColorStop(0, 'rgba(222, 250, 252, 0.15)');
  glassGrad.addColorStop(1, 'rgba(222, 250, 252, 0)');
  ctx.fillStyle = glassGrad;
  ctx.beginPath();
  ctx.moveTo(visorX - 4, visorY - 2);
  ctx.lineTo(visorX + 52, visorY - 2);
  ctx.quadraticCurveTo(visorX + 20, visorY + 12, visorX - 4, visorY + 28);
  ctx.closePath();
  ctx.fill();

  // Scanning laser beam inside visor.
  if (scanning) {
   const scanY = visorY + 6 + (reduced ? 0.5 : 0.5 + 0.5 * Math.sin(t * 3.8)) * 33;
   const beamGrad = ctx.createLinearGradient(0, scanY - 12, 0, scanY + 12);
   beamGrad.addColorStop(0, 'rgba(130, 240, 236, 0)');
   beamGrad.addColorStop(0.5, 'rgba(130, 240, 236, 0.28)');
   beamGrad.addColorStop(1, 'rgba(130, 240, 236, 0)');
   ctx.fillStyle = beamGrad;
   ctx.fillRect(visorX, scanY - 12, 78, 24);
   ctx.strokeStyle = 'rgba(196, 252, 248, 0.85)';
   ctx.lineWidth = 1.4;
   ctx.beginPath();
   ctx.moveTo(visorX, scanY);
   ctx.lineTo(visorX + 78, scanY);
   ctx.stroke();
  }

  // Glitch chromatic scan slices inside visor.
  if (glitch) {
   const sliceY = visorY + (reduced ? 14 : Math.floor((t * 18) % 3) * 13 + 5);
   ctx.fillStyle = 'rgba(244, 118, 128, 0.24)';
   ctx.fillRect(visorX, sliceY, 78, 5);
   ctx.fillStyle = 'rgba(122, 236, 242, 0.22)';
   ctx.fillRect(visorX + 6, sliceY + 11, 72, 3.5);
  }

  // Inner screen bounce along lower visor edge.
  ctx.fillStyle = warmGem
   ? 'rgba(242, 134, 118, 0.18)'
   : responding || thinking || scanning
    ? 'rgba(130, 228, 226, 0.20)'
    : 'rgba(126, 222, 222, 0.12)';
  ctx.beginPath();
  ctx.ellipse(vx, visorY + 45, 34, 13, 0, 0, Math.PI * 2);
  ctx.fill();

  // Soft cheek blushes on warm / shy / proud expressions.
  if (happy || loving || responding || shy || proud) {
   ctx.fillStyle = shy
    ? 'rgba(246, 146, 170, 0.44)'
    : loving
     ? 'rgba(246, 146, 170, 0.34)'
     : proud
      ? 'rgba(248, 212, 138, 0.25)'
      : 'rgba(132, 228, 224, 0.22)';
   for (const bx of [-24.5, 24.5]) {
    ctx.beginPath();
    ctx.ellipse(bx + fx * 0.85, 12.5 + fy * 0.85, shy ? 7.2 : 6.2, shy ? 3.8 : 3.2, 0, 0, Math.PI * 2);
    ctx.fill();
   }
  }

  // Smooth centered periodic blink.
  const cycle = t % 4.2;
  const blink = !reduced && cycle > 4.03 ? Math.sin(((cycle - 4.03) / 0.17) * Math.PI) : 0;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const offset of [-16.5, 16.5]) {
   const ex = offset + fx;
   const ey = 1.5 + fy;
   if (sleeping) {
    ctx.strokeStyle = 'rgba(155, 236, 236, 0.22)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(ex, ey - 1, 6.4, 0.14 * Math.PI, 0.86 * Math.PI);
    ctx.stroke();
    ctx.strokeStyle = '#a8e3e2';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(ex, ey - 1, 6.4, 0.14 * Math.PI, 0.86 * Math.PI);
    ctx.stroke();
   } else if (dizzy) {
    const spin = reduced ? 0.4 : (offset < 0 ? t * 7.5 : -t * 7.5);
    ctx.strokeStyle = 'rgba(154, 240, 238, 0.28)';
    ctx.lineWidth = 4.4;
    drawSpiral(ctx, ex, ey, spin, 8.2);
    ctx.strokeStyle = '#d4faf7';
    ctx.lineWidth = 2.2;
    drawSpiral(ctx, ex, ey, spin, 8.2);
   } else if (glitch) {
    ctx.strokeStyle = 'rgba(248, 138, 146, 0.40)';
    ctx.lineWidth = 5.4;
    ctx.beginPath();
    ctx.moveTo(ex - 5.5, ey - 5.5); ctx.lineTo(ex + 5.5, ey + 5.5);
    ctx.moveTo(ex + 5.5, ey - 5.5); ctx.lineTo(ex - 5.5, ey + 5.5);
    ctx.stroke();
    ctx.strokeStyle = '#ffe2e5';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(ex - 5.5, ey - 5.5); ctx.lineTo(ex + 5.5, ey + 5.5);
    ctx.moveTo(ex + 5.5, ey - 5.5); ctx.lineTo(ex - 5.5, ey + 5.5);
    ctx.stroke();
   } else if (winking && offset > 0) {
    ctx.strokeStyle = 'rgba(155, 240, 236, 0.26)';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(ex - 6, ey + 1.5);
    ctx.quadraticCurveTo(ex, ey - 2.2, ex + 6, ey + 1.5);
    ctx.stroke();
    ctx.strokeStyle = '#dafcf8';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(ex - 6, ey + 1.5);
    ctx.quadraticCurveTo(ex, ey - 2.2, ex + 6, ey + 1.5);
    ctx.stroke();
   } else if (loving) {
    ctx.fillStyle = 'rgba(246, 152, 176, 0.28)';
    drawHeart(ctx, ex, ey + 0.5, 9.2);
    const heartGrad = ctx.createLinearGradient(ex, ey - 7, ex, ey + 7);
    heartGrad.addColorStop(0, '#ffe3ea');
    heartGrad.addColorStop(1, '#f49cb3');
    ctx.fillStyle = heartGrad;
    drawHeart(ctx, ex, ey + 0.5, 7.2);
   } else if (happy || proud) {
    ctx.strokeStyle = proud ? 'rgba(252, 224, 146, 0.30)' : 'rgba(155, 240, 236, 0.26)';
    ctx.lineWidth = 6.8;
    ctx.beginPath();
    ctx.arc(ex, ey + 4, 6.8, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();
    ctx.strokeStyle = proud ? '#fff6d8' : '#dcfcf8';
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.arc(ex, ey + 4, 6.8, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();
   } else {
    const baseH = scanning
     ? 9.5
     : idea
      ? 19.5
      : surprised
       ? 20.5
       : shy
        ? 14.5
        : curious
         ? (offset < 0 ? 13 : 19)
         : 17;
    const eh = Math.max(2.2, baseH * (1 - blink * 0.88));
    const ew = scanning ? 11.5 : surprised || idea ? 9.2 : 8.2;

    // Soft eye aura.
    ctx.fillStyle = annoyed
     ? 'rgba(244, 154, 128, 0.28)'
     : idea
      ? 'rgba(250, 230, 150, 0.28)'
      : 'rgba(154, 242, 238, 0.22)';
    ctx.beginPath();
    ctx.roundRect(ex - ew / 2 - 2.2, ey - eh / 2 - 2.2, ew + 4.4, eh + 4.4, (ew + 4.4) / 2);
    ctx.fill();

    // Luminous pill iris.
    const eyeGrad = ctx.createLinearGradient(ex, ey - eh / 2, ex, ey + eh / 2);
    eyeGrad.addColorStop(0, annoyed ? '#fff0e6' : idea ? '#fffef0' : '#eefffd');
    eyeGrad.addColorStop(1, annoyed ? '#f4a88e' : idea ? '#a8f0e6' : '#9be5df');
    ctx.fillStyle = eyeGrad;
    ctx.beginPath();
    ctx.roundRect(ex - ew / 2, ey - eh / 2, ew, eh, Math.min(ew / 2, eh / 2));
    ctx.fill();

    // Specular catchlight (4-point star sparkle on idea, glossy dot otherwise).
    if (eh > 7.5) {
     if (idea) {
      ctx.fillStyle = '#ffffff';
      drawStar(ctx, ex, ey - 1.5, 3.6);
     } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.beginPath();
      ctx.arc(ex - 1.5, ey - eh * 0.24, 1.45, 0, Math.PI * 2);
      ctx.fill();
     }
    }

    // State eyelids & brows.
    if (annoyed) {
     ctx.fillStyle = '#072a43';
     ctx.beginPath();
     if (offset < 0) {
      ctx.moveTo(ex - 7, ey - 12);
      ctx.lineTo(ex + 7, ey - 12);
      ctx.lineTo(ex + 7, ey - 1.5);
     } else {
      ctx.moveTo(ex - 7, ey - 12);
      ctx.lineTo(ex + 7, ey - 12);
      ctx.lineTo(ex - 7, ey - 1.5);
     }
     ctx.closePath();
     ctx.fill();
    } else if (concerned) {
     ctx.fillStyle = '#072a43';
     ctx.beginPath();
     if (offset < 0) {
      ctx.moveTo(ex - 7, ey - 12);
      ctx.lineTo(ex + 6, ey - 12);
      ctx.lineTo(ex - 7, ey - 3.5);
     } else {
      ctx.moveTo(ex - 6, ey - 12);
      ctx.lineTo(ex + 7, ey - 12);
      ctx.lineTo(ex + 7, ey - 3.5);
     }
     ctx.closePath();
     ctx.fill();
    } else if (focused) {
     ctx.fillStyle = '#082c46';
     ctx.fillRect(ex - 7, ey - 12, 14, 6.2);
     ctx.strokeStyle = 'rgba(156, 236, 234, 0.65)';
     ctx.lineWidth = 1.6;
     ctx.beginPath();
     ctx.moveTo(ex - 5.5, ey - 5.8);
     ctx.lineTo(ex + 5.5, ey - 5.8);
     ctx.stroke();
    }

    if (curious && !thinking && offset > 0) {
     ctx.strokeStyle = 'rgba(176, 240, 236, 0.72)';
     ctx.lineWidth = 1.8;
     ctx.beginPath();
     ctx.arc(ex, ey - 7.5, 6.2, Math.PI * 1.18, Math.PI * 1.82);
     ctx.stroke();
    }
   }
  }

  // Expressive mouth.
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = annoyed || glitch ? '#f0a698' : '#97dbe0';
  if (sleeping) {
   const r = reduced ? 2.4 : 2.1 + Math.sin(t * 1.1) * 0.65;
   ctx.strokeStyle = '#8cc8cf';
   ctx.beginPath();
   ctx.arc(fx, 14 + fy, r, 0, Math.PI * 2);
   ctx.stroke();
  } else if (dizzy) {
   ctx.beginPath();
   ctx.moveTo(fx - 7, 14 + fy);
   ctx.quadraticCurveTo(fx - 3.5, 11 + fy, fx, 14 + fy);
   ctx.quadraticCurveTo(fx + 3.5, 17 + fy, fx + 7, 14 + fy);
   ctx.stroke();
  } else if (glitch) {
   ctx.beginPath();
   ctx.moveTo(fx - 7, 15 + fy);
   ctx.lineTo(fx - 3.5, 12 + fy);
   ctx.lineTo(fx, 16 + fy);
   ctx.lineTo(fx + 3.5, 12 + fy);
   ctx.lineTo(fx + 7, 15 + fy);
   ctx.stroke();
  } else if (annoyed) {
   ctx.beginPath();
   ctx.moveTo(fx - 5.5, 15.5 + fy);
   ctx.lineTo(fx + 5.5, 14.5 + fy);
   ctx.stroke();
  } else if (shy) {
   ctx.strokeStyle = '#f2b3c2';
   ctx.beginPath();
   ctx.arc(fx - 3, 13.2 + fy, 3, 0.1 * Math.PI, 0.92 * Math.PI);
   ctx.stroke();
   ctx.beginPath();
   ctx.arc(fx + 3, 13.2 + fy, 3, 0.08 * Math.PI, 0.9 * Math.PI);
   ctx.stroke();
  } else if (scanning || focused) {
   ctx.beginPath();
   ctx.moveTo(fx - 4.5, 14.5 + fy);
   ctx.lineTo(fx + 4.5, 14.5 + fy);
   ctx.stroke();
  } else if (concerned) {
   ctx.beginPath();
   ctx.arc(fx, 18.5 + fy, 4.8, Math.PI * 1.15, Math.PI * 1.85);
   ctx.stroke();
  } else if (idea) {
   ctx.fillStyle = 'rgba(248, 228, 150, 0.35)';
   ctx.strokeStyle = '#f8e9a8';
   ctx.beginPath();
   ctx.arc(fx, 12.2 + fy, 5.2, 0, Math.PI);
   ctx.closePath();
   ctx.fill();
   ctx.stroke();
  } else if (responding) {
   const mh = reduced ? 3.2 : 2.5 + Math.abs(Math.sin(t * 11)) * 2.4;
   ctx.fillStyle = 'rgba(155, 236, 234, 0.35)';
   ctx.beginPath();
   ctx.ellipse(fx, 14 + fy, 5.2, mh, 0, 0, Math.PI * 2);
   ctx.fill();
   ctx.strokeStyle = '#c5f4f2';
   ctx.stroke();
  } else if (surprised) {
   ctx.strokeStyle = '#b4ece8';
   ctx.beginPath();
   ctx.arc(fx, 14.5 + fy, 3.1, 0, Math.PI * 2);
   ctx.stroke();
  } else {
   ctx.beginPath();
   ctx.arc(fx, 11.2 + fy, happy || loving || proud ? 5.8 : 4.8, 0.12 * Math.PI, 0.88 * Math.PI);
   ctx.stroke();
  }

  ctx.restore();

  // High-contrast emote badges and floating overlays.
  if (waving) {
   ctx.fillStyle = '#e5f6f4';
   ctx.strokeStyle = '#84c2ca';
   ctx.lineWidth = 1.4;
   ctx.beginPath();
   ctx.roundRect(-67, -68, 40, 24, 9);
   ctx.fill();
   ctx.stroke();
   ctx.fillStyle = '#1d4968';
   ctx.font = 'bold 13.5px Segoe UI, system-ui, sans-serif';
   ctx.textAlign = 'center';
   ctx.fillText('Oi!', -47, -51.5);
  }

  if (sleeping) {
   ctx.font = 'bold 12px Segoe UI, system-ui, sans-serif';
   ctx.textAlign = 'center';
   for (let i = 0; i < 3; i++) {
    const p = reduced ? (i + 0.5) / 3 : ((t * 0.42 + i / 3) % 1);
    const alpha = Math.sin(p * Math.PI) * 0.9;
    const zx = 34 + p * 22;
    const zy = -30 - p * 32;
    ctx.fillStyle = `rgba(42, 86, 118, ${alpha})`;
    ctx.font = `bold ${Math.round(10 + p * 7)}px Segoe UI, system-ui, sans-serif`;
    ctx.fillText(i % 2 === 0 ? 'z' : 'Z', zx, zy);
   }
  }

  if (dizzy) {
   for (let i = 0; i < 3; i++) {
    const a = (reduced ? 0.3 : t * 3.4) + (i * Math.PI * 2) / 3;
    const sx2 = Math.cos(a) * 32;
    const sy2 = -57 + Math.sin(a) * 7.5;
    ctx.fillStyle = i % 2 === 0 ? '#eab84e' : '#58bfb9';
    drawStar(ctx, sx2, sy2, 4.6 + Math.sin(a) * 1.1);
   }
  }

  if (annoyed) {
   const pulse = reduced ? 1 : 1 + Math.sin(t * 14) * 0.12;
   ctx.save();
   ctx.translate(45, -43);
   ctx.scale(pulse, pulse);
   ctx.strokeStyle = '#d95d54';
   ctx.lineWidth = 2.4;
   ctx.lineCap = 'round';
   for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as [number, number][]) {
    ctx.beginPath();
    ctx.moveTo(dx * 7, dy * 2.2);
    ctx.quadraticCurveTo(dx * 2.2, dy * 2.2, dx * 2.2, dy * 7);
    ctx.stroke();
   }
   ctx.restore();
  }

  if (shy) {
   const hy = -42 + (reduced ? 0 : Math.sin(t * 3.2) * 2.5);
   ctx.fillStyle = 'rgba(240, 128, 154, 0.88)';
   drawHeart(ctx, -46, hy, 7.5);
  }

  if (proud) {
   const py = -45 + (reduced ? 0 : Math.sin(t * 3) * 1.8);
   ctx.fillStyle = '#fff5d6';
   ctx.strokeStyle = '#d9ad4e';
   ctx.lineWidth = 1.5;
   ctx.beginPath();
   ctx.arc(44, py, 12, 0, Math.PI * 2);
   ctx.fill();
   ctx.stroke();
   ctx.fillStyle = '#c8922e';
   drawStar(ctx, 44, py, 7.5);
  }

  if (idea) {
   const iy = -46 + (reduced ? 0 : Math.sin(t * 4.5) * 2);
   ctx.strokeStyle = '#e5b342';
   ctx.lineWidth = 1.8;
   ctx.lineCap = 'round';
   for (let i = 0; i < 5; i++) {
    const a = -Math.PI * 0.85 + (i * Math.PI * 0.7) / 4;
    ctx.beginPath();
    ctx.moveTo(43 + Math.cos(a) * 11, iy + Math.sin(a) * 11);
    ctx.lineTo(43 + Math.cos(a) * 15, iy + Math.sin(a) * 15);
    ctx.stroke();
   }
   ctx.fillStyle = '#fff5cc';
   ctx.strokeStyle = '#d8a538';
   ctx.lineWidth = 1.5;
   ctx.beginPath();
   ctx.arc(43, iy, 8, 0, Math.PI * 2);
   ctx.fill();
   ctx.stroke();
   ctx.fillStyle = '#4c7696';
   ctx.beginPath();
   ctx.roundRect(39.5, iy + 7.2, 7, 4, 1.5);
   ctx.fill();
  }

  if (glitch) {
   ctx.fillStyle = '#fce8e8';
   ctx.strokeStyle = '#d96666';
   ctx.lineWidth = 1.5;
   ctx.beginPath();
   ctx.moveTo(44, -56);
   ctx.lineTo(55, -36);
   ctx.lineTo(33, -36);
   ctx.closePath();
   ctx.fill();
   ctx.stroke();
   ctx.fillStyle = '#b43c3c';
   ctx.font = 'bold 13px Segoe UI, system-ui, sans-serif';
   ctx.textAlign = 'center';
   ctx.fillText('!', 44, -40);
  }

  if (curious && !thinking) {
   const qy = -45 + (reduced ? 0 : Math.sin(t * 4) * 2);
   ctx.fillStyle = '#e5f6f4';
   ctx.strokeStyle = '#84c2ca';
   ctx.lineWidth = 1.4;
   ctx.beginPath();
   ctx.arc(44, qy, 12.5, 0, Math.PI * 2);
   ctx.fill();
   ctx.stroke();
   ctx.fillStyle = '#1d4968';
   ctx.font = 'bold 18px Segoe UI, system-ui, sans-serif';
   ctx.textAlign = 'center';
   ctx.fillText('?', 44, qy + 6.5);
  }

  if (celebrating) {
   for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3 + (reduced ? 0 : t * 1.2);
    const sx2 = Math.cos(angle) * 62;
    const sy2 = Math.sin(angle) * 52;
    ctx.fillStyle = i % 2 ? '#5cbcb8' : '#3a78a0';
    drawStar(ctx, sx2, sy2, i % 2 ? 5.2 : 4.2);
   }
  }

  if (thinking) {
   ctx.fillStyle = '#e5f6f4';
   ctx.strokeStyle = '#84c2ca';
   ctx.lineWidth = 1.4;
   ctx.beginPath();
   ctx.roundRect(14, -68, 49, 23, 10);
   ctx.fill();
   ctx.stroke();
   ctx.beginPath();
   ctx.arc(24, -40, 3.2, 0, Math.PI * 2);
   ctx.fill();
   ctx.stroke();
   for (let i = 0; i < 3; i++) {
    ctx.fillStyle = '#285675';
    ctx.beginPath();
    ctx.arc(26.5 + i * 12, -56.5 + (reduced ? 0 : Math.sin(t * 5 - i * 0.8) * 2.2), 2.5, 0, Math.PI * 2);
    ctx.fill();
   }
  }

  if (responding) {
   ctx.lineCap = 'round';
   for (let i = 0; i < 3; i++) {
    const alpha = reduced ? 0.72 - i * 0.16 : 0.45 + 0.45 * Math.abs(Math.sin(t * 5 - i * 0.7));
    ctx.strokeStyle = `rgba(110, 206, 210, ${alpha})`;
    ctx.lineWidth = 2.2 - i * 0.3;
    ctx.beginPath();
    ctx.arc(48, -6, 10 + i * 5.2, -0.58, 0.58);
    ctx.stroke();
   }
  }

  ctx.restore();
 }
}


