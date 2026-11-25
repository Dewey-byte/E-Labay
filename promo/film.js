// E-Labay presentation (9:16): pure function of time. window.seek(t) paints frame t.
// Timing is in beats (u) on the 92 bpm grid; the narration's lines and words come from
// audio/vo_lines.json (a synthetic male narrator made and placed by audio/vo_tts.py). docs/shotlist.md is the plan.
// Every screen is a real capture of the app (assets/shots/), never a drawn imitation.
import * as M from './lib/motion.js';

const { W, H, FORMAT, E, prog, lerp, clamp, springU, springKeys, SPRING, wobble, font, layout, glyph, text, fill, rrect, U, shake } = M;

// Brand tokens (assets/brand.json): forest green is the one accent.
const C = {
  green: '#1E6B3A', greenDark: '#134A27', mint: '#E6F2E8', mint2: '#CDE6D2',
  paper: '#F5F7F5', ink: '#1C2620', inkSoft: '#5E6B63', white: '#FFFFFF', bezel: '#18211B',
};
const DISPLAY = 'Display', UI = 'UI';

// Shot boundaries (beats). Lines land at 1, 9, 17.5, 26.5, 36, 45, 53, 61.5.
const B = { hook: 0, title: 8, collector: 17, assess: 26, points: 35.5, faculty: 44.5, board: 52.5, end: 61, out: 76 };

// Phone card: a window onto a real screenshot. It bleeds off the bottom edge on purpose.
const CARD = { x: 110, y: 600, w: 860, h: 1911, r: 60 };
const IMG_W = 1080, IMG_H = 2400;
const TOP = [1, 540, 829];     // camera [zoom, px, py] that shows the top of a screen
const BOTTOM = [1, 540, 1571]; // ... and the bottom (the card is a window that can pan)

let VO = [];      // narration lines (audio/vo_lines.json)
const s = FORMAT.safe;

// ------------------------------------------------------------------ hits (sound on every accent)
const HITS = [
  [0, 'leaf springs in', 'pop', { pitch: 'D5' }],
  [8, 'field folds into the icon', 'whoosh', { len: 0.45 }],
  [8, 'icon lands', 'thud'],
  [13.5, 'phone rises', 'whoosh', { len: 0.5, from: 400, to: 1600 }],
  [17, 'screen: schedules', 'click'],
  [26, 'whip to assessment', 'whoosh', { len: 0.35 }],
  [28.2, 'push to categories', 'tick'],
  [31.2, 'score bar', 'pop', { pitch: 'E5' }],
  [32.6, 'review sheet', 'whoosh', { len: 0.3, from: 2200, to: 800 }],
  [35.5, 'collection completed', 'click'],
  [36, '+30 points', 'coins'],
  [36.1, '+30 badge', 'pop', { pitch: 'A5' }],
  [44.5, 'whip to faculty office', 'whoosh', { len: 0.35 }],
  [48.8, 'pan to dashboard', 'whoosh', { len: 0.3, pan: 0.3 }],
  [52.5, 'leaderboard', 'click'],
  [55.5, 'pan to your row', 'tick'],
  [61.5, 'green sheet + logo', 'impact'],
  [61.75, 'logo bell', 'bell', { pitch: 'D6' }],
];

// ------------------------------------------------------------------ helpers
const tU = (t) => U(t);                // seconds -> beats
const lineAt = (i) => VO[i - 1];       // 1-based narration line

function shadowed(ctx, draw, blur = 60, oy = 24, color = 'rgba(19,74,39,0.28)') {
  ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.shadowOffsetY = oy; draw(); ctx.restore();
}

// Draw a screenshot inside a box with a camera: image point (px, py) sits at the centre of the
// box's visible part, scaled by zoom; clamped so the image always covers the visible window.
function camDraw(ctx, img, x, y, w, h, [z, px, py]) {
  if (!img) return;
  const sc = (w / IMG_W) * z;
  const visBottom = Math.min(y + h, H);
  const cx = x + w / 2, cy = (y + visBottom) / 2;
  let dx = cx - px * sc, dy = cy - py * sc;
  dx = clamp(dx, x + w - IMG_W * sc, x);
  dy = Math.min(dy, y);
  dy = Math.max(dy, visBottom - IMG_H * sc);
  ctx.drawImage(img, dx, dy, IMG_W * sc, IMG_H * sc);
}

// The phone: dark bezel, rounded screen, soft green shadow. `screens` paints inside the screen clip.
function phone(ctx, screens, { dx = 0, dy = 0, k = 1, rot = 0 } = {}) {
  const x = CARD.x + dx, y = CARD.y + dy, w = CARD.w, h = CARD.h;
  ctx.save();
  ctx.translate(x + w / 2, y + 400); ctx.rotate(rot); ctx.scale(k, k); ctx.translate(-(x + w / 2), -(y + 400));
  shadowed(ctx, () => { rrect(ctx, x - 12, y - 12, w + 24, h + 24, CARD.r + 12); ctx.fillStyle = C.bezel; ctx.fill(); });
  ctx.save(); rrect(ctx, x, y, w, h, CARD.r); ctx.clip();
  ctx.fillStyle = C.paper; ctx.fillRect(x, y, w, h);
  screens(x, y, w, h);
  ctx.restore();
  ctx.restore();
}

// Screen change inside the phone: old screen slides up and out as the new one slides up in.
function screenPush(ctx, imgA, camA, imgB, camB, x, y, w, h, p) {
  const e = E.inOutCubic(clamp(p));
  const vis = Math.min(y + h, H) - y;
  if (e < 1) { ctx.save(); ctx.translate(0, -e * vis); camDraw(ctx, imgA, x, y, w, h, camA); ctx.restore(); }
  if (e > 0) { ctx.save(); ctx.translate(0, (1 - e) * vis); camDraw(ctx, imgB, x, y, w, h, camB); ctx.restore(); }
}

// ------------------------------------------------------------------ captions
const wrapCache = new Map();
function wrap(ctx, words, f, maxW) {
  const key = f + '|' + words.join(' ');
  if (wrapCache.has(key)) return wrapCache.get(key);
  ctx.font = f;
  const space = ctx.measureText(' ').width;
  const lines = [[]]; let lw = 0;
  words.forEach((wd, i) => {
    const ww = ctx.measureText(wd).width;
    if (lines[lines.length - 1].length && lw + space + ww > maxW) { lines.push([]); lw = 0; }
    const ln = lines[lines.length - 1];
    ln.push({ i, wd, x: ln.length ? lw + space : 0, w: ww });
    lw = ln.length > 1 ? lw + space + ww : ww;
  });
  wrapCache.set(key, lines);
  return lines;
}

// Kicker + the narration line, each word lighting up as it is spoken. Enters on the line's
// first beat (rising from a mask), leaves upward at `outU`.
function caption(ctx, u, n, { kicker, inU, outU, color = C.ink, dim = 0.24 } = {}) {
  const L = lineAt(n); if (!L) return;
  if (u < inU || u > outU + 0.3) return;
  const enter = springU(u, inU, SPRING.snappy);
  const leave = E.inCubic(prog(u, outU, outU + 0.3));
  const size = 50, lh = 62, f = font(size, 900, DISPLAY);
  const words = L.words.map((w) => w[0]);
  const lines = wrap(ctx, words, f, s.w);
  const top = 300;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, top - 70, W, 360); ctx.clip();
  const lift = (1 - enter) * 70 + leave * 340;
  if (kicker) {
    text(ctx, kicker, s.x, top - lift, font(34, 500, UI), C.green, 'left', 4);
  }
  ctx.font = f; ctx.textAlign = 'left';
  lines.forEach((ln, li) => {
    const base = top + 74 + li * lh - lift;
    ln.forEach((g) => {
      const wt = tU(L.words[g.i][1]);
      const on = E.outCubic(prog(u, wt - 0.15, wt + 0.35));
      ctx.globalAlpha = dim + (1 - dim) * on;
      ctx.fillStyle = color;
      ctx.fillText(g.wd, s.x + g.x, base);
    });
  });
  ctx.restore();
}

// ------------------------------------------------------------------ S1 hook + S2 title (green -> icon)
const HOOK_LINES = [['How', 'well', 'does'], ['our', 'campus'], ['segregate', 'its'], ['waste?']];
function hookText(ctx, u) {
  const L = lineAt(1); if (!L) return;
  const size = 116, f = font(size, 900, DISPLAY), lh = 124;
  let k = 0;
  HOOK_LINES.forEach((row, r) => {
    let x = s.x;
    ctx.font = f;
    row.forEach((wd) => {
      const wt = tU(L.words[k][1]) - 0.1;
      const p = springU(u, wt, SPRING.bouncy);
      const out = E.inBack(prog(u, B.title - 0.55 + r * 0.04, B.title - 0.1 + r * 0.04), 1.6);
      if (p > 0) {
        const lay = layout(ctx, wd, f, -0.02 * size);
        const y = s.y + 120 + r * lh + (1 - p) * 90 - out * 900;
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, s.y + 140 + r * lh); ctx.clip();
        lay.glyphs.forEach((g) => glyph(ctx, g.ch, x + g.cx, y, f, wd === 'waste?' ? C.mint2 : C.white));
        ctx.restore();
        x += lay.width + size * 0.26;
      } else {
        x += layout(ctx, wd, f, -0.02 * size).width + size * 0.26;
      }
      k++;
    });
  });
}

// The hook's recycling mark turns 1/24 of a circle on each word of line 1 (a spring per word).
function ratchet(u) {
  const L = lineAt(1); if (!L) return 0;
  return [...new Set(L.words.map((w) => w[1]))].reduce((a, t) => a + springU(u, tU(t) - 0.05, SPRING.bouncy) * (Math.PI / 12), 0);
}

function sceneOpen(ctx, u, IMG) {
  // Green field folds into the app icon on beat 8 (a match: the field IS the icon's background).
  const fold = springU(u, B.title - 0.15, SPRING.snappy);
  const iconS = 300, iconX = W / 2, iconY = 720;
  const rise = springU(u, 13.9, SPRING.gentle);             // phone rises once the title has cleared
  const fly = E.inOutCubic(prog(u, 13.2, 14.3));            // lockup shrinks into the header first
  const gone = E.inCubic(prog(u, B.collector - 0.6, B.collector - 0.3));
  const curS = lerp(iconS, 104, fly);
  const curX = lerp(iconX, s.x + 52, fly);
  const curY = lerp(iconY, 378, fly) - gone * 380;

  fill(ctx, C.paper);
  // phone (login screen) rises from below during the title
  if (u >= 13.8) {
    phone(ctx, (x, y, w, h) => camDraw(ctx, IMG.login, x, y, w, h, TOP), { dy: (1 - rise) * 1400 });
  }

  // field -> rounded icon square
  const fw = lerp(W + 40, curS, fold), fh = lerp(H + 40, curS, fold);
  const fx = lerp(W / 2, curX, fold), fy = lerp(H / 2, curY, fold);
  const r = lerp(0, curS * 0.3, fold);
  const iconAlpha = 1;
  if (iconAlpha > 0) {
    ctx.save(); ctx.globalAlpha = iconAlpha;
    if (fold > 0.02 && fold < 0.999 || u >= B.title) shadowed(ctx, () => { rrect(ctx, fx - fw / 2, fy - fh / 2, fw, fh, r); ctx.fillStyle = C.green; ctx.fill(); }, 50 * fold, 18 * fold);
    else { rrect(ctx, fx - fw / 2, fy - fh / 2, fw, fh, r); ctx.fillStyle = C.green; ctx.fill(); }
    // recycling mark: huge and slow in the hook, shrinking into the icon
    const recS = lerp(1500, curS * 0.78, fold);
    const recA = lerp(0.13, 0.22, fold);
    ctx.save(); ctx.globalAlpha = iconAlpha * recA;
    ctx.translate(fx, lerp(1180, curY, fold)); ctx.rotate((u * 0.02 + ratchet(u)) * (1 - fold));
    if (IMG.recycle) ctx.drawImage(IMG.recycle, -recS / 2, -recS / 2, recS, recS);
    ctx.restore();
    // leaf: springs in on frame 0, then becomes the icon's leaf
    const leafIn = springU(u, -0.3, SPRING.bouncy);
    const leafS = lerp(520, curS * 0.48, fold) * leafIn * (1 + 0.05 * wobble(u - 0.2, 1.6, 3) * (1 - fold));
    if (IMG.leaf && leafS > 1) ctx.drawImage(IMG.leaf, fx - leafS / 2, lerp(1180, curY, fold) - leafS / 2, leafS, leafS);
    ctx.restore();
  }

  if (u < B.title) { hookText(ctx, u); return; }

  // Title: wordmark + subline; when the phone rises they glide up and become the caption.
  const L = lineAt(2);
  const m = fly;                                         // move to the header lockup
  const f = font(150, 900, DISPLAY);
  const lay = layout(ctx, 'E-Labay', f, -3);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, lerp(H, 560, m)); ctx.clip();
  ctx.translate(0, -gone * 380);
  ctx.save();
  ctx.translate(lerp(W / 2, s.x + 128 + lay.width * 0.31, m), lerp(1050, 410, m)); ctx.scale(lerp(1, 0.62, m), lerp(1, 0.62, m));
  const start = L ? tU(L.words[1][1]) - 0.35 : 9.4;
  lay.glyphs.forEach((g, j) => {
    const p = springU(u, start + j * 0.06, SPRING.bouncy);
    if (p <= 0) return;
    ctx.save(); ctx.beginPath(); ctx.rect(-W, -400, 2 * W, 440); ctx.clip();
    glyph(ctx, g.ch, -lay.width / 2 + g.cx, (1 - p) * 120, f, g.ch === '-' ? C.green : C.ink);
    ctx.restore();
  });
  ctx.restore();
  if (L) {
    const sp = E.outCubic(prog(u, tU(L.words[2][1]) - 0.2, tU(L.words[2][1]) + 0.6));
    ctx.globalAlpha = sp;
    const sub = 'Waste collection tracking for faculty offices';
    text(ctx, sub, lerp(W / 2, s.x, m), lerp(1142, 494, m) + (1 - sp) * 30, font(lerp(44, 40, m), 500, UI), C.inkSoft, m > 0.5 ? 'left' : 'center');
  }
  ctx.restore();
}

// ------------------------------------------------------------------ S3-S7 product scenes
const NOTIF_SCHEDULED = [42, 1331, 996, 277];   // real card in 15_notifications.png
const NOTIF_POINTS = [42, 433, 996, 277];

function notifCard(ctx, img, rect, cx, cy, k, rot = 0) {
  if (!img || k <= 0) return;
  const [sx, sy, sw, sh] = rect;
  const w = 880 * k, h = (880 * sh / sw) * k;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
  shadowed(ctx, () => { rrect(ctx, -w / 2, -h / 2, w, h, 26 * k); ctx.fillStyle = '#fff'; ctx.fill(); }, 50, 20, 'rgba(19,74,39,0.30)');
  ctx.save(); rrect(ctx, -w / 2, -h / 2, w, h, 26 * k); ctx.clip();
  ctx.drawImage(img, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
  ctx.restore(); ctx.restore();
}

// "+30 pts": the figure the app just awarded, lifted out of the screen for emphasis.
function pointsBadge(ctx, u, dx) {
  const k = springU(u, 36, SPRING.bouncy), back = E.inBack(prog(u, 40.3, 40.9), 1.4);
  if (k <= 0 || back >= 1) return;
  const sc = k * (1 - back);
  const cx = lerp(540, 700, k) + dx, cy = lerp(1240, 1190, k) + back * 120;
  const f = font(120, 900, DISPLAY);
  ctx.save(); ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.rotate(-0.06 + 0.04 * wobble(u - 36, 1.8, 4));
  const label = '+30 pts';
  ctx.font = f; const tw = ctx.measureText(label).width;
  shadowed(ctx, () => { rrect(ctx, -tw / 2 - 46, -100, tw + 92, 150, 75); ctx.fillStyle = C.green; ctx.fill(); }, 50, 22, 'rgba(19,74,39,0.35)');
  text(ctx, label, 0, 20, f, C.white, 'center', -2);
  ctx.restore();
}

function sceneProduct(ctx, u, IMG) {
  fill(ctx, C.paper);
  // soft mint band behind the phone gives depth without a gradient
  ctx.fillStyle = C.mint; ctx.fillRect(0, 980, W, H - 980);

  // ---- captions
  caption(ctx, u, 3, { kicker: 'THE COLLECTOR', inU: B.collector, outU: B.assess - 0.35 });
  caption(ctx, u, 4, { kicker: 'THE COLLECTOR', inU: B.assess, outU: B.points - 0.35 });
  caption(ctx, u, 5, { kicker: 'VERIFIED POINTS', inU: B.points, outU: B.faculty - 0.35 });
  caption(ctx, u, 6, { kicker: 'FACULTY OFFICE', inU: B.faculty, outU: B.board - 0.35 });
  caption(ctx, u, 7, { kicker: 'CAMPUS LEADERBOARD', inU: B.board, outU: B.end - 0.45 });

  // ---- phones (whips keep both phones on screen while they pass)
  const whip = (u0) => E.inOutCubic(prog(u, u0 - 0.35, u0 + 0.35));

  // S3 collector: login -> schedules inside the same phone, notification card flies out
  if (u < B.assess + 0.4) {
    const w = whip(B.assess);
    const cam = springKeys(u, [[B.collector, TOP], [21.5, [1, 540, 960]]], SPRING.gentle);
    phone(ctx, (x, y, ww, hh) => {
      if (u < B.collector + 0.6) screenPush(ctx, IMG.login, TOP, IMG.schedules, cam, x, y, ww, hh, prog(u, B.collector - 0.25, B.collector + 0.35));
      else camDraw(ctx, IMG.schedules, x, y, ww, hh, cam);
    }, { dx: -w * 1150 });
    const L = lineAt(3);
    const nu = L ? tU(L.words[7][1]) - 0.2 : 22.5;      // "office"
    const k = springU(u, nu, SPRING.bouncy);
    if (k > 0) notifCard(ctx, IMG.notifications, NOTIF_SCHEDULED, lerp(540, 560, k) - w * 1150, lerp(1500, 1330, k), 0.55 + 0.45 * k, -0.035 * k);
  }

  // S4 assessment: push to the categories, pan to the live score, review sheet rises
  if (u >= B.assess - 0.4 && u < B.points + 0.2) {
    const w = whip(B.assess);
    const cam = springKeys(u, [[B.assess, TOP], [28.2, [1.15, 540, 1300]], [31.2, BOTTOM]], SPRING.gentle);
    phone(ctx, (x, y, ww, hh) => {
      camDraw(ctx, IMG.scoring, x, y, ww, hh, cam);
      const sheet = E.outCubic(prog(u, 32.4, 33.2));
      if (sheet > 0) {
        const visB = Math.min(y + hh, H);
        ctx.save(); ctx.beginPath(); ctx.rect(x, lerp(visB, y, sheet), ww, visB - y); ctx.clip();
        camDraw(ctx, IMG.review, x, y, ww, hh, cam);
        ctx.restore();
      }
    }, { dx: (1 - w) * 1150 });
  }

  // S5 points: cut to the confirmation, punch in on +30, pull back to the four results
  if (u >= B.points && u < B.faculty + 0.4) {
    const w = whip(B.faculty);
    const cam = springKeys(u, [[B.points, [1.12, 540, 1100]], [40.6, [1, 540, 1150]]], SPRING.gentle);
    const sq = 0.035 * wobble(u - 36, 2.2, 5);
    ctx.save();
    if (u >= 36) shake(ctx, u, 36, 10);
    phone(ctx, (x, y, ww, hh) => camDraw(ctx, IMG.submitted, x, y, ww, hh, cam), { dx: -w * 1150, k: 1 + sq });
    ctx.restore();
    pointsBadge(ctx, u, -w * 1150);
  }

  // S6 faculty office: notifications, then pan to the dashboard (both phones visible in the pan)
  if (u >= B.faculty - 0.4 && u < B.board + 0.2) {
    const w = whip(B.faculty);
    const pan = E.inOutCubic(prog(u, 48.5, 49.3));
    const camN = springKeys(u, [[B.faculty, TOP], [46, [1, 540, 1000]]], SPRING.gentle);
    const camD = springKeys(u, [[48.5, TOP]], SPRING.gentle);
    phone(ctx, (x, y, ww, hh) => camDraw(ctx, IMG.notifications, x, y, ww, hh, camN), { dx: (1 - w) * 1150 - pan * 1150 });
    if (pan > 0) phone(ctx, (x, y, ww, hh) => camDraw(ctx, IMG.facultyDash, x, y, ww, hh, camD), { dx: (1 - pan) * 1150 });
    const L6 = lineAt(6);
    const nu = L6 ? tU(L6.words[3][1]) - 0.2 : 46.5;    // "result"
    const k = springU(u, nu, SPRING.bouncy), back = E.inCubic(prog(u, 48.3, 48.8));
    if (k > 0 && back < 1) notifCard(ctx, IMG.notifications, NOTIF_POINTS, 540 - pan * 1150, lerp(1350, 1270, k) - back * 40, (0.55 + 0.45 * k) * (1 - back * 0.3), 0.03 * k);
  }

  // S7 leaderboard: screen push, podium, then your highlighted row
  if (u >= B.board - 0.3) {
    const camL = springKeys(u, [[B.board, [1, 540, 1000]], [55.5, [1, 540, 1420]]], SPRING.gentle);
    phone(ctx, (x, y, ww, hh) => {
      if (u < B.board + 0.6) screenPush(ctx, IMG.facultyDash, TOP, IMG.board, camL, x, y, ww, hh, prog(u, B.board - 0.3, B.board + 0.35));
      else camDraw(ctx, IMG.board, x, y, ww, hh, camL);
    });
  }
}

// ------------------------------------------------------------------ S8 end card
function sceneEnd(ctx, u, IMG) {
  const L = lineAt(8);
  // green sheet rises over the leaderboard (rounded top, like the app's own sheets)
  const rise = E.inOutCubic(prog(u, B.end - 0.4, B.end + 0.5));
  const top = lerp(H, 0, rise);
  ctx.save();
  rrect(ctx, 0, top, W, H - top + 80, lerp(80, 0, rise)); ctx.fillStyle = C.green; ctx.fill();
  ctx.restore();
  if (rise < 0.4) return;
  const land = L ? tU(L.start) : 61.5;
  const k = springU(u, land - 0.15, SPRING.bouncy);
  const sz = 300 * k;
  if (IMG.logo && sz > 1) {
    shadowed(ctx, () => {
      ctx.save(); rrect(ctx, W / 2 - sz / 2, 640 - sz / 2, sz, sz, sz * 0.3); ctx.clip();
      ctx.drawImage(IMG.logo, W / 2 - sz / 2, 640 - sz / 2, sz, sz);
      ctx.restore();
    }, 60, 26, 'rgba(0,0,0,0.30)');
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 3;
    rrect(ctx, W / 2 - sz / 2, 640 - sz / 2, sz, sz, sz * 0.3); ctx.stroke(); ctx.restore();
  }
  const f = font(150, 900, DISPLAY);
  const lay = layout(ctx, 'E-Labay', f, -3);
  const x0 = (W - lay.width) / 2, base = 960;
  lay.glyphs.forEach((g, j) => {
    const p = springU(u, land + 0.1 + j * 0.05, SPRING.bouncy);
    if (p <= 0) return;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, base + 40); ctx.clip();
    glyph(ctx, g.ch, x0 + g.cx, base + (1 - p) * 120, f, C.white);
    ctx.restore();
  });
  // tagline: three short lines, each on the phrase where it is said
  const tag = ['Segregate right.', 'Earn points.', 'Keep our campus clean.'];
  const at = L ? [L.phrases[1][0], L.phrases[2][0], L.phrases[3][0]].map(tU) : [62.9, 64.6, 66.4];
  tag.forEach((ln, i) => {
    const p = springU(u, at[i] - 0.15, SPRING.snappy);
    if (p <= 0) return;
    const y = 1110 + i * 92;
    ctx.save(); ctx.beginPath(); ctx.rect(0, y - 70, W, 96); ctx.clip();
    text(ctx, ln, W / 2, y + (1 - p) * 90, font(66, 900, DISPLAY), i === 2 ? C.mint2 : C.white, 'center');
    ctx.restore();
  });
  const lp = E.outCubic(prog(u, at[2] + 1.6, at[2] + 2.4));
  if (lp > 0) {
    ctx.save(); ctx.globalAlpha = lp;
    text(ctx, 'Campus Waste Management & Collection Tracking', W / 2, 1440 + (1 - lp) * 24, font(38, 500, UI), C.mint2, 'center', 1);
    ctx.restore();
  }
}

M.film({
  fonts: [font(100, 900, DISPLAY), font(40, 500, UI)],
  images: {
    login: 'assets/shots/01_login.png',
    schedules: 'assets/shots/05_schedules.png',
    scoring: 'assets/shots/08_assessment_scoring.png',
    review: 'assets/shots/10_review_sheet.png',
    submitted: 'assets/shots/11_submitted.png',
    facultyDash: 'assets/shots/14_faculty_dashboard.png',
    notifications: 'assets/shots/15_notifications.png',
    board: 'assets/shots/16_leaderboard_faculty.png',
    logo: 'assets/logo_square.png',
    leaf: 'assets/mark_leaf.png',
    recycle: 'assets/mark_recycle.png',
  },
  hits: HITS,
  samples: (t) => 8,
  async init() {
    VO = await fetch('audio/vo_lines.json').then((r) => r.json());
    // soft ticks under the hook's words, blips under the end card's three lines
    HITS.push([tU(VO[5].words[3][1]) - 0.2, 'points notification', 'blip', { pitch: 'E6' }]);
    [...new Set(VO[0].words.map(([, t]) => t))].forEach((t, i) => HITS.push([tU(t), `hook word ${i + 1}`, 'tick', { gain: 0.5 }]));
    VO[7].phrases.slice(1, 4).forEach(([t], i) => HITS.push([tU(t), `tagline ${i + 1}`, 'blip', { pitch: ['A5', 'B5', 'D6'][i] }]));
  },
  draw(ctx, u, t, IMG) {
    if (u < B.collector - 0.3) sceneOpen(ctx, u, IMG);
    else if (u < B.end + 0.6) sceneProduct(ctx, u, IMG);
    if (u >= B.end - 0.4) sceneEnd(ctx, u, IMG);
  },
});
