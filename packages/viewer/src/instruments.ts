// Instruments: overlays drawn on a 2D canvas over the view, like a car's
// dashboard: small round gauges at the bottom, the view left clear.
//
// - Flying: a row of gauges, a light aircraft's panel: ground speed (m/s, a
//   needle on a log dial from 1 to 10,000, the value in it), attitude (sky and
//   ground split by the horizon, moved by the pitch), heading (a compass rose
//   turning under a fixed pointer, the bearing in it), height above the
//   ground (a log dial; the altitude above the ellipsoid and the ground's
//   height in it), and the climb rate (a needle up or down, log, to 1,000
//   m/s); the position under them.
// - Driving: a speedometer (km/h; R in reverse) with the heading above it,
//   and the wheel (left–right) and pedal (throttle up, brake down) beside it.
// - On foot: the inventory along the bottom (what's in hand outlined, a gun's
//   rounds beside it), each gun's magazine in the bottom right (its rounds
//   drawn in it, stacked from the top as a double-stack magazine holds them;
//   the count and the spares under it; the one in hand bright), a red dot sight's reticle with a gun in hand (a dot in
//   a ring, bright aiming; swaying with their steps, where shots go), and a
//   hint now and then (what F does).
//
// Drawn as light lines with a dark outline, so they read over sky and ground.

import { FOV_Y } from "./camera.ts";

export interface FlightData {
  bearing: number;  // degrees clockwise from north
  pitch: number;    // radians, up positive
  speed: number;    // m/s over the ground
  climb: number;    // m/s, up positive
  altitude: number; // m above the ellipsoid
  agl: number;      // m above the ground
  ground: number;   // the ground's height, m above the ellipsoid
  lat: number;
  lon: number;
}

/** Where they're going, on the screen: its clip x, y over w (may be off the screen), whether it's behind them, a label. */
export interface Waypoint {
  ndc: [number, number];
  behind: boolean;
  label: string;
}

export interface HandData {
  slots: string[];    // the inventory's items, by name
  selected: number;   // the one in hand
  rounds?: string;    // a gun in hand: what's in it ("18/18", "reloading")
  mags: Mag[];        // each gun they have, in inventory order
  kit: string[];      // what they carry not in hand, a line each (wearing, pockets, backpack), top to bottom
  crosshair: boolean; // a gun in hand
  aiming: boolean;
  sway: [number, number];  // the crosshair off the middle, radians right and up
}

/** A gun's magazine: what's in it, of how many; a rifle's (long and curved) or a pistol's; in hand; being reloaded. */
export interface Mag {
  rounds: number;
  magazine: number;
  spare: number;     // rounds besides, to reload with
  rifle: boolean;
  inHand: boolean;
  reloading: boolean;
}

export interface DriveData {
  kmh: number;      // negative in reverse
  bearing: number;  // degrees clockwise from north
  wheel: number;    // −1 (left) .. 1
  pedal: number;    // −1 (brake) .. 1 (throttle)
  fuel: number;     // the tank, 0 (empty) .. 1 (full)
}

const INK = "#f4fbff", OUTLINE = "rgb(10 20 30 / 0.75)", ACCENT = "#7fe0a0", BRAKE = "#ff7a6a";
/** The waypoint's chevron: half its width (px), how far it keeps from the edge (px), its colour. */
const WAYPOINT = { size: 14, margin: 40, color: "#ffb02e" };
/** px between the kit's lines (wearing, pockets, pack) over the inventory. */
const KIT_LINE = 16;
/** The fuel gauge goes amber below this share of a tank. */
const FUEL_LOW = 0.15;
const FONT = "system-ui, sans-serif";
/** The red dot sight's reticle, like a Holosun's: a dot and a ring, MOA across, drawn this many times true size. */
const RETICLE = "#ff2a1f", RETICLE_DOT = 2, RETICLE_RING = 32, RETICLE_SCALE = 3;
/** The speedometer's dial: 0 to this many km/h, over a 270° sweep. */
const DIAL_MAX = 200;
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

export class Instruments {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
  }

  /**
   * Clears, sized to the window; then draws one set of instruments (or none), what's in hand on foot, and a hint at
   * the bottom if there is one.
   */
  draw(flight?: FlightData, drive?: DriveData, hint?: string, hand?: HandData, waypoint?: Waypoint): void {
    const { canvas, ctx } = this, dpr = devicePixelRatio;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (drive) this.dashboard(w, h, drive);
    else if (flight) this.hud(w, h, flight);
    if (hand) this.hand(w, h, hand);
    if (waypoint) this.waypoint(w, h, waypoint);
    if (hint) this.text(hint, w / 2, h - 70, 15, "center");
  }

  // --- where they're going -----------------------------------------------------------

  /**
   * A chevron over where they're going, over everything: on the screen, pointing down at it, its label under; off it
   * (or behind them), at the edge, pointing the way to turn.
   */
  private waypoint(w: number, h: number, d: Waypoint): void {
    const [cx, cy] = [w / 2, h / 2];
    let [x, y] = [(d.ndc[0] * 0.5 + 0.5) * w, (0.5 - d.ndc[1] * 0.5) * h];
    const m = WAYPOINT.margin, on = !d.behind && x > m && x < w - m && y > m && y < h - m;
    let angle = Math.PI / 2;  // pointing down
    if (!on) {
      // Toward it from the middle (behind them: the other way), to the edge.
      let [dx, dy] = [x - cx, y - cy];
      if (d.behind) [dx, dy] = [-dx, -dy];
      const s = Math.min(Math.abs((cx - m) / (dx || 1e-6)), Math.abs((cy - m) / (dy || 1e-6)));
      [x, y, angle] = [cx + dx * s, cy + dy * s, Math.atan2(dy, dx)];
    }
    const ctx = this.ctx, r = WAYPOINT.size;
    ctx.save();
    ctx.translate(x, on ? y - r : y);
    ctx.rotate(angle - Math.PI / 2);
    // A chevron pointing +y (down, before the turn): two strokes, outlined.
    for (const [color, width] of [[OUTLINE, 7], [WAYPOINT.color, 4]] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(-r, -r * 0.4);
      ctx.lineTo(0, r * 0.4);
      ctx.lineTo(r, -r * 0.4);
      ctx.stroke();
    }
    ctx.restore();
    const ly = on ? y - 2 * r - 16 : y + (y > cy ? -r - 18 : r + 6);
    this.text(d.label, Math.max(60, Math.min(w - 60, x)), ly, 13, "center", WAYPOINT.color);
  }

  // --- on foot -----------------------------------------------------------------------

  /** The inventory along the bottom (the slot in hand outlined, with its rounds); a crosshair with a gun in hand. */
  private hand(w: number, h: number, d: HandData): void {
    const bw = 150, bh = 26, y = h - 26, x0 = w / 2 - (d.slots.length * (bw + 6)) / 2 + bw / 2;
    d.slots.forEach((name, i) => {
      const x = x0 + i * (bw + 6), on = i === d.selected;
      this.box(x, y, bw, bh, on ? ACCENT : "rgb(255 255 255 / 0.35)");
      this.text(`${i + 1}  ${name}${on && d.rounds ? `  ${d.rounds}` : ""}`, x, y + 5, 13, "center", on ? INK : "rgb(244 251 255 / 0.6)");
    });
    d.kit.forEach((line, k) => this.text(line, w / 2, y - 26 - KIT_LINE * (d.kit.length - 1 - k), 12, "center", "rgb(244 251 255 / 0.75)"));
    this.mags(w, h, d.mags);
    if (!d.crosshair) return;
    // Off the middle by its sway, as the view projects it.
    const f = h / 2 / Math.tan(FOV_Y / 2);
    const [cx, cy] = [w / 2 + f * Math.tan(d.sway[0]), h / 2 - f * Math.tan(d.sway[1])];
    this.reticle(cx, cy, f, d.aiming);
  }

  /**
   * A red dot sight's reticle at (cx, cy), `f` px per unit of tan(angle): a RETICLE_DOT MOA dot in a RETICLE_RING MOA
   * ring, glowing, RETICLE_SCALE times true size; bright aiming, faint at the hip.
   */
  private reticle(cx: number, cy: number, f: number, aiming: boolean): void {
    const ctx = this.ctx, px = (moa: number) => (f * RETICLE_SCALE * moa * Math.PI) / (180 * 60);
    ctx.save();
    ctx.globalAlpha = aiming ? 1 : 0.45;
    ctx.shadowColor = RETICLE;
    ctx.shadowBlur = 6;
    ctx.strokeStyle = ctx.fillStyle = RETICLE;
    ctx.lineWidth = Math.max(1.5, px(1));
    ctx.beginPath();
    ctx.arc(cx, cy, px(RETICLE_RING / 2), 0, 2 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1.5, px(RETICLE_DOT / 2)), 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }

  // --- flying ------------------------------------------------------------------------

  private hud(w: number, h: number, d: FlightData): void {
    const r = Math.min(46, h * 0.07, (w - 40) / 12), gap = r * 2 + 18, cy = h - r - 40;
    const x = (k: number) => w / 2 + (k - 2) * gap;
    // Ground speed: 1 to 10,000 m/s, a decade every 67.5°.
    this.gauge(x(0), cy, r, logDial(d.speed, 4), ["1", "10", "100", "1k", "10k"], "GS m/s", fmt(d.speed));
    this.attitude(x(1), cy, r, d.pitch);
    this.compass(x(2), cy, r, d.bearing);
    // Above the ground: 1 to 100,000 m.
    this.gauge(x(3), cy, r, logDial(d.agl, 5), ["1", "10", "100", "1k", "10k", "100k"], "AGL m", fmt(d.agl),
      [`ALT ${fmt(d.altitude)}`, `GND ${fmt(d.ground)}`]);
    this.climb(x(4), cy, r, d.climb);
    const lat = `${Math.abs(d.lat).toFixed(5)}°${d.lat >= 0 ? "N" : "S"}`, lon = `${Math.abs(d.lon).toFixed(5)}°${d.lon >= 0 ? "E" : "W"}`;
    this.text(`${lat}  ${lon}`, w / 2, h - 14, 11, "center", "rgb(244 251 255 / 0.75)");
  }

  /** A gauge's face: a dark disc and its rim. */
  private face(cx: number, cy: number, r: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgb(10 20 30 / 0.5)";
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = "rgb(244 251 255 / 0.35)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /**
   * A dial over 270° (from lower left, clockwise through the top): its labels evenly along it, the needle at `t`
   * (0..1 of the sweep), the reading and its unit in it, and lines under it.
   */
  private gauge(cx: number, cy: number, r: number, t: number, labels: string[], unit: string, reading: string, under: string[] = []): void {
    this.face(cx, cy, r);
    const angle = (f: number) => ((225 - 270 * Math.min(1, Math.max(0, f))) * Math.PI) / 180;
    const at = (a: number, rr: number): [number, number] => [cx + rr * Math.cos(a), cy - rr * Math.sin(a)];
    const n = labels.length - 1;
    for (let k = 0; k <= 4 * n; k++) {
      const a = angle(k / (4 * n)), major = k % 4 === 0;
      this.stroke([at(a, r), at(a, r - (major ? 8 : 4))], major ? 1.5 : 1);
      if (major) this.text(labels[k / 4]!, ...at(a, r - 17), 9, "center", INK, 3);
    }
    this.stroke([at(angle(t), -6), at(angle(t), r - 4)], 2.5, ACCENT);
    this.text(reading, cx, cy + r * 0.5, 13, "center");
    this.text(unit, cx, cy + r * 0.5 + 11, 8, "center", "rgb(244 251 255 / 0.7)");
    under.forEach((line, k) => this.text(line, cx, cy + r + 18 + 12 * k, 10, "center", "rgb(244 251 255 / 0.8)"));
  }

  /** The attitude: sky over ground in the disc, the horizon moved down by the pitch (90° to the rim), a fixed aircraft. */
  private attitude(cx: number, cy: number, r: number, pitch: number): void {
    const ctx = this.ctx;
    this.face(cx, cy, r);
    const y = cy + (pitch / (Math.PI / 2)) * r;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.clip();
    ctx.fillStyle = "rgb(70 130 200 / 0.7)";
    ctx.fillRect(cx - r, cy - r, 2 * r, Math.max(0, y - (cy - r)));
    ctx.fillStyle = "rgb(120 90 55 / 0.75)";
    ctx.fillRect(cx - r, y, 2 * r, Math.max(0, cy + r - y));
    // Rungs every 10°, short ones every 5°.
    for (let deg = -80; deg <= 80; deg += 5) {
      if (deg === 0) continue;
      const ry = y - (deg / 90) * r, half = deg % 10 === 0 ? r * 0.3 : r * 0.15;
      if (Math.abs(ry - cy) < r - 4) this.stroke([[cx - half, ry], [cx + half, ry]], 1, "rgb(244 251 255 / 0.8)");
    }
    this.stroke([[cx - r, y], [cx + r, y]], 1.5);
    ctx.restore();
    this.stroke([[cx - r * 0.55, cy], [cx - r * 0.18, cy], [cx, cy + r * 0.12], [cx + r * 0.18, cy], [cx + r * 0.55, cy]], 2.5, ACCENT);
    this.text(`${Math.round((pitch * 180) / Math.PI)}°`, cx, cy + r + 18, 10, "center", "rgb(244 251 255 / 0.8)");
  }

  /** The heading: a compass rose turned so the bearing is up, under a fixed pointer; the bearing in the middle. */
  private compass(cx: number, cy: number, r: number, bearing: number): void {
    this.face(cx, cy, r);
    const at = (deg: number, rr: number): [number, number] => {
      const a = ((deg - bearing) * Math.PI) / 180;
      return [cx + rr * Math.sin(a), cy - rr * Math.cos(a)];
    };
    for (let deg = 0; deg < 360; deg += 10) {
      const major = deg % 30 === 0;
      this.stroke([at(deg, r), at(deg, r - (major ? 7 : 4))], major ? 1.5 : 1);
      if (deg % 45 === 0) this.text(COMPASS[deg / 45]!, ...at(deg, r - 16), deg % 90 === 0 ? 11 : 9, "center", deg === 0 ? ACCENT : INK, 4);
    }
    this.stroke([[cx - 6, cy - r - 3], [cx, cy - r + 6], [cx + 6, cy - r - 3]], 2, ACCENT);
    const b = ((Math.round(bearing) % 360) + 360) % 360;
    this.text(`${String(b).padStart(3, "0")}°`, cx, cy + 5, 13, "center");
  }

  /** The climb rate: a needle from 9 o'clock, up for climbing, down for sinking, log to 1,000 m/s either way (at ±135°). */
  private climb(cx: number, cy: number, r: number, climb: number): void {
    this.face(cx, cy, r);
    const angle = (v: number) => Math.PI - Math.sign(v) * logDial(Math.abs(v), 3) * (Math.PI * 0.75);
    const at = (a: number, rr: number): [number, number] => [cx + rr * Math.cos(a), cy - rr * Math.sin(a)];
    for (const [v, label] of [[0, "0"], [10, "10"], [100, "100"], [1000, "1k"], [-10, "10"], [-100, "100"], [-1000, "1k"]] as const) {
      const a = angle(v);
      this.stroke([at(a, r), at(a, r - 8)], 1.5);
      this.text(label, ...at(a, r - 17), 9, "center", INK, 3);
    }
    this.stroke([at(angle(climb), -6), at(angle(climb), r - 4)], 2.5, climb < -0.05 ? BRAKE : ACCENT);
    this.text(`${climb >= 0 ? "▲" : "▼"} ${Math.abs(climb).toFixed(Math.abs(climb) < 10 ? 1 : 0)}`, cx + r * 0.25, cy + r * 0.5, 12, "center");
    this.text("VS m/s", cx + r * 0.25, cy + r * 0.5 + 11, 8, "center", "rgb(244 251 255 / 0.7)");
  }

  // --- driving -----------------------------------------------------------------------

  private dashboard(w: number, h: number, d: DriveData): void {
    const r = Math.min(90, h * 0.14), cx = w / 2, cy = h - r - 46;
    // The dial: from 225° (0 km/h, lower left) clockwise through the top to −45° (DIAL_MAX, lower right).
    const angle = (kmh: number) => ((225 - (270 * Math.min(kmh, DIAL_MAX)) / DIAL_MAX) * Math.PI) / 180;
    const at = (a: number, rr: number): [number, number] => [cx + rr * Math.cos(a), cy - rr * Math.sin(a)];
    const ctx = this.ctx;
    ctx.fillStyle = "rgb(10 20 30 / 0.45)";
    ctx.beginPath();
    ctx.arc(cx, cy, r + 8, 0, 2 * Math.PI);
    ctx.fill();
    for (let v = 0; v <= DIAL_MAX; v += 10) {
      const major = v % 20 === 0, a = angle(v);
      this.stroke([at(a, r), at(a, r - (major ? 12 : 6))], major ? 2 : 1);
      if (v % 40 === 0) this.text(String(v), ...at(a, r - 26), 11, "center", INK, 4);
    }
    const speed = Math.abs(d.kmh);
    this.stroke([at(angle(speed), -10), at(angle(speed), r - 6)], 3, ACCENT);
    this.text(speed.toFixed(0), cx, cy + r * 0.42, 26, "center");
    this.text(d.kmh < -0.5 ? "R  km/h" : "km/h", cx, cy + r * 0.42 + 16, 11, "center");
    // The heading above the dial.
    const b = ((Math.round(d.bearing) % 360) + 360) % 360;
    this.text(`${COMPASS[Math.round(b / 45) % 8]} ${String(b).padStart(3, "0")}°`, cx, cy - r - 18, 14, "center");
    // The wheel under the dial: where it's turned, full lock at the ends.
    const ww = r * 1.6, wy = h - 22;
    this.stroke([[cx - ww / 2, wy], [cx + ww / 2, wy]], 2);
    this.stroke([[cx, wy - 4], [cx, wy + 4]], 1);
    this.stroke([[cx + (d.wheel * ww) / 2, wy - 8], [cx + (d.wheel * ww) / 2, wy + 8]], 3, ACCENT);
    // The fuel gauge left of the dial: E at the bottom, F at the top, filled to the level; amber when low.
    const fx = cx - r - 30, fh = r * 1.4, low = d.fuel < FUEL_LOW;
    this.stroke([[fx, cy - fh / 2], [fx, cy + fh / 2]], 1);
    if (d.fuel > 0) this.stroke([[fx, cy + fh / 2], [fx, cy + fh / 2 - d.fuel * fh]], 6, low ? WAYPOINT.color : ACCENT);
    this.text("F", fx - 12, cy - fh / 2 - 6, 11, "center");
    this.text("E", fx - 12, cy + fh / 2 - 6, 11, "center", low ? WAYPOINT.color : INK);
    // The pedal right of the dial: throttle up from the middle, brake down.
    const px = cx + r + 30, ph = r * 1.4;
    this.stroke([[px, cy - ph / 2], [px, cy + ph / 2]], 1);
    if (d.pedal !== 0) this.stroke([[px, cy], [px, cy - (d.pedal * ph) / 2]], 6, d.pedal > 0 ? ACCENT : BRAKE);
    this.text("F: get out · V: fly", cx + r + 30, h - 18, 11, "center");
  }

  // --- drawing -----------------------------------------------------------------------

  /** A polyline: a dark outline, then the line. */
  private stroke(points: [number, number][], width: number, color = INK): void {
    const ctx = this.ctx;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = width + 2.5;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  private text(s: string, x: number, y: number, size: number, align: CanvasTextAlign, color = INK, dy = 0): void {
    const ctx = this.ctx;
    ctx.font = `600 ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.lineWidth = 3;
    ctx.strokeStyle = OUTLINE;
    ctx.strokeText(s, x, y + dy);
    ctx.fillStyle = color;
    ctx.fillText(s, x, y + dy);
  }

  /**
   * The magazines, right to left from the bottom right corner (above the credits): each an outline (a pistol's short
   * and straight, a rifle's long and curved forward), its rounds in it (brass, tips forward: to the left), stacked
   * zigzag from the top as the spring pushes them; under it how many, and the spares.
   */
  private mags(w: number, h: number, mags: Mag[]): void {
    const ctx = this.ctx, step = 2;  // px down the magazine a round
    let x = w - 30;
    for (let i = mags.length - 1; i >= 0; i--) {
      const m = mags[i]!, mw = m.rifle ? 16 : 13, mh = m.magazine * step + 8, bottom = h - 50, top = bottom - mh;
      const color = m.inHand ? INK : "rgb(244 251 255 / 0.45)";
      // Its shape: a rifle's leans forward (to the left, its gun facing that way) as it goes down.
      const curve = m.rifle ? 10 : 2;
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(x - mw / 2, top);
        ctx.lineTo(x + mw / 2, top);
        ctx.quadraticCurveTo(x + mw / 2 - curve * 0.3, (top + bottom) / 2, x + mw / 2 - curve, bottom);
        ctx.lineTo(x - mw / 2 - curve, bottom);
        ctx.quadraticCurveTo(x - mw / 2 - curve * 0.3, (top + bottom) / 2, x - mw / 2, top);
        ctx.closePath();
      };
      path();
      ctx.fillStyle = "rgb(10 20 30 / 0.55)";
      ctx.fill();
      // The rounds, from the top: each a case and a tip, left and right of the middle in turn, following its curve.
      ctx.globalAlpha = m.inHand ? 1 : 0.55;
      for (let k = 0; k < (m.reloading ? 0 : m.rounds); k++) {
        const y = top + 5 + k * step, t = (y - top) / mh, lean = -0.6 * curve * t * (1 - t) - curve * t * t;
        const cx = x + lean + (k % 2 ? 1.6 : -1.6), len = mw - 6;
        ctx.fillStyle = "#d8a23e";
        ctx.fillRect(cx - len / 2 + 2, y - 1.3, len - 2, 2.6);
        ctx.fillStyle = "#b8683a";
        ctx.beginPath();
        ctx.ellipse(cx - len / 2 + 2, y, 2.2, 1.3, 0, Math.PI / 2, (3 * Math.PI) / 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      path();
      ctx.lineWidth = m.inHand ? 2 : 1.5;
      ctx.strokeStyle = color;
      ctx.stroke();
      this.text(m.reloading ? "…" : `${m.rounds}`, x - curve / 2, bottom + 16, m.inHand ? 15 : 13, "center", color);
      if (m.spare > 0) this.text(`+${m.spare}`, x - curve / 2, bottom + 31, 11, "center", "rgb(244 251 255 / 0.7)");
      x -= mw + curve + 24;
    }
  }

  /** A value's box, centered at (x, y). */
  private box(x: number, y: number, w: number, h: number, edge = INK): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgb(10 20 30 / 0.55)";
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = edge;
    ctx.strokeRect(x - w / 2, y - h / 2, w, h);
  }
}

/** Where `v` falls on a log dial marked 1, 10, … 10^decades evenly, 0..1 (1 and under at the start). */
export function logDial(v: number, decades: number): number {
  const a = Math.abs(v);
  return a <= 1 ? 0 : Math.min(1, Math.log10(a) / decades);
}

/** A reading: whole meters, thousands grouped by a thin space. */
const fmt = (v: number) => Math.round(v).toLocaleString("en-US").replace(/,/g, " ");
