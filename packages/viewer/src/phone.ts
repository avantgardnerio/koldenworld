// The phone, lower left, always (walking, driving, flying): a status bar with
// the clock, a mini map of the streets and buildings around the player
// (turning with the camera, so up is where they look; them an arrow, below
// the middle so more of what's ahead shows), and, above their balance in their bank app (Vonmo), their health as their
// Flipbit watch (paired over Bluetooth) reports it: hearts. Notifications
// (notify) drop over the top of the map for a few seconds. Above the map,
// the police scanner: how many stars they're wanted at; whether a 911 call's
// going through, how many units are after them and whether they're seen, or
// how long till they cool off; in jail, how long left. A DOM element over the canvas; the map is a 2D canvas, redrawn
// every frame from the loaded fine cells' road graphs and building footprints.

import { edgeHalfWidth, type Buildings, type RoadGraph } from "@game/world";
import { alertTone, ding } from "./audio.ts";

/** The map: m from the arrow to the map's sides; its size (CSS px), and where the arrow is (of its height, from the top). */
const RANGE = 160;
const SIZE = { w: 168, h: 240 }, ARROW = 0.62;
/** The map is redrawn when they've moved this far (m) or turned this much (radians), at most every MIN_REDRAW ms. */
const REDRAW = { move: 0.5, turn: 0.01 }, MIN_REDRAW = 50;
const COLORS = { ground: "#2f3a34", building: "#56605c", road: "#c9ced2", you: "#ff5a3c", dest: "#2f8cff" };

/** A fine cell for the map: its roads and buildings (in its frame) and its frame → the view frame. */
export interface MapCell {
  roads?: RoadGraph;
  footprints?: Buildings;
  model: Float32Array;
}

/** A full health's hearts. */
export const HEARTS = 3;

/** s a notification shows. */
const NOTICE = 4;
/** Seconds an emergency alert stays over the screen. */
export const ALERT = 25;

/** The clock, read off a local time given as UTC (main.ts localTime). */
const CLOCK = new Intl.DateTimeFormat([], { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

export class Phone {
  private el: HTMLElement;
  private clock: HTMLElement;
  private bank: HTMLElement;
  private battery: HTMLElement;
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private hearts: HTMLElement;
  private notice: HTMLElement;
  private noticeUntil = 0;  // performance.now() ms
  private route: HTMLElement;
  private scanner: HTMLElement;
  private stars: HTMLElement;
  private status: HTMLElement;
  private last = { x: NaN, y: NaN, heading: NaN, ms: -Infinity, clock: "", bank: "", battery: "", hearts: "", route: "", stars: "", status: "" };

  constructor(parent: HTMLElement) {
    this.el = document.createElement("div");
    this.el.id = "phone";
    this.el.innerHTML = `<div class="bar"><span class="clock"></span><span>▂▄▆ <span class="battery"></span></span></div>` +
      `<div class="scanner"><div><span class="app">scanner</span><span class="stars"></span></div><div class="status"></div></div>` +
      `<div class="screen"><canvas></canvas><div class="route" hidden></div><div class="notice" hidden></div>` +
      `<div class="alert" hidden></div></div>` +
      `<div class="watch"><span class="app"><span class="bt">ᛒ</span> flipbit</span><span class="hearts"></span></div>` +
      `<div class="bank"><span class="app">vonmo</span><span class="balance"></span></div>`;
    parent.append(this.el);
    this.clock = this.el.querySelector(".clock")!;
    this.bank = this.el.querySelector(".balance")!;
    this.battery = this.el.querySelector(".battery")!;
    this.hearts = this.el.querySelector(".hearts")!;
    this.notice = this.el.querySelector(".notice")!;
    this.route = this.el.querySelector(".route")!;
    this.scanner = this.el.querySelector(".scanner")!;
    this.stars = this.el.querySelector(".stars")!;
    this.status = this.el.querySelector(".status")!;
    this.canvas = this.el.querySelector("canvas")!;
    this.canvas.style.width = `${SIZE.w}px`;
    this.canvas.style.height = `${SIZE.h}px`;
    this.ctx = this.canvas.getContext("2d")!;
  }

  /** An emergency alert (a Wireless Emergency Alert): over the whole screen, its tone sounding, for ALERT s. */
  alert(title: string, text: string): void {
    const el = this.el.querySelector<HTMLElement>(".alert")!;
    el.innerHTML = "<b></b>";
    el.firstElementChild!.textContent = title;
    el.append(text);
    el.hidden = false;
    alertTone();
    window.setTimeout(() => (el.hidden = true), ALERT * 1000);
  }

  /** Shows a notification (app: its name, as the rows show it) for NOTICE s, with its ding. */
  notify(app: string, text: string): void {
    this.notice.innerHTML = `<b></b> `;
    this.notice.firstElementChild!.textContent = app;
    this.notice.append(text);
    this.notice.hidden = false;
    this.noticeUntil = performance.now() + NOTICE * 1000;
    ding();
  }

  /**
   * The time and its battery (0..1), the map around `at` (view frame) facing `heading`, their hearts (of HEARTS), their
   * Vonmo balance; where they're
   * going, if anywhere (a pin, on the map's edge if it's off it; its name and how far, over the map).
   */
  draw(o: {
    at: readonly [number, number]; heading: number; time: Date; day?: number; hearts: number; money: number; battery: number; cells: Iterable<MapCell>;
    dest?: { at: readonly [number, number]; name: string; left: number; turn?: string; street?: string }; route?: Float64Array;
    wanted: { stars: number; calling: boolean; cool: number; units: number; seen: boolean; jail: number };
  }): void {
    // The text only when it changes; the map only once they've moved or turned (and not too often).
    // After day 0 (a collapse: collapse.ts), the days since, not the weekday.
    const clock = o.day === undefined || o.day < 0 ? CLOCK.format(o.time) : `Day ${o.day} · ${TIME.format(o.time)}`;
    const l = this.last, bank = `$${o.money.toLocaleString()}`;
    if (clock !== l.clock) this.clock.textContent = l.clock = clock;
    if (bank !== l.bank) this.bank.textContent = l.bank = bank;
    // Its battery, a percent (low: red).
    const battery = `${Math.round(100 * o.battery)}%`;
    if (battery !== l.battery) {
      this.battery.textContent = l.battery = battery;
      this.battery.classList.toggle("low", o.battery < 0.2);
    }
    const hearts = "♥".repeat(o.hearts) + "♡".repeat(Math.max(0, HEARTS - o.hearts));
    if (hearts !== l.hearts) this.hearts.textContent = l.hearts = hearts;
    if (!this.notice.hidden && performance.now() > this.noticeUntil) this.notice.hidden = true;
    const w = o.wanted, stars = "★".repeat(w.stars) + "☆".repeat(5 - w.stars);
    const units = `${w.units} unit${w.units === 1 ? "" : "s"}`;
    const status = w.jail ? `in jail · ${Math.ceil(w.jail)} s` : w.calling ? "911 call in progress…"
      : w.stars && w.seen ? `suspect in sight · ${units}` : w.stars && w.units ? `${units} responding · cooling ${Math.ceil(w.cool)} s`
      : w.stars ? `cooling off · ${Math.ceil(w.cool)} s` : "all quiet";
    if (stars !== l.stars || status !== l.status) {
      [l.stars, l.status] = [stars, status];
      this.stars.textContent = stars;
      this.status.textContent = status;
      this.scanner.classList.toggle("hot", w.stars > 0);
    }
    // The street they're on, and the next turn (where to: the chevron and the pin; how far: the line).
    const route = !o.dest ? "" : [o.dest.street && `on ${o.dest.street}`, o.dest.turn].filter(Boolean).join("\n");
    if (route !== l.route) {
      l.route = route;
      this.route.hidden = !route;
      this.route.textContent = route;
      l.ms = -Infinity;  // and the pin, now
    }
    // (Else once a second anyway, for cells coming in.)
    const now = performance.now(), dh = o.heading - l.heading;
    const turned = Math.abs(dh - 2 * Math.PI * Math.round(dh / (2 * Math.PI))), moved = Math.hypot(o.at[0] - l.x, o.at[1] - l.y);
    if (now - l.ms < MIN_REDRAW || (!(moved > REDRAW.move) && !(turned > REDRAW.turn) && now - l.ms < 1000)) return;
    [l.x, l.y, l.heading, l.ms] = [o.at[0], o.at[1], o.heading, now];
    const ctx = this.ctx, [pw, ph] = [Math.round(SIZE.w * devicePixelRatio), Math.round(SIZE.h * devicePixelRatio)];
    if (this.canvas.width !== pw || this.canvas.height !== ph) [this.canvas.width, this.canvas.height] = [pw, ph];
    const k = pw / 2 / RANGE, [ax, ay] = [pw / 2, ph * ARROW];  // px per m; the arrow
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.ground;
    ctx.fillRect(0, 0, pw, ph);
    // View frame (x east, y north) → the map: about them, turned so `heading` is up, y down.
    const turn = Math.PI / 2 - o.heading, [c, s] = [Math.cos(turn), Math.sin(turn)];
    ctx.setTransform(k * c, -k * s, -k * s, -k * c, ax - k * (c * o.at[0] - s * o.at[1]), ay + k * (s * o.at[0] + c * o.at[1]));
    const near = (m: Float32Array, reach: number) => Math.hypot(m[12]! - o.at[0], m[13]! - o.at[1]) < reach;
    for (const cell of o.cells) {
      const m = cell.model, b = cell.footprints, g = cell.roads;
      if (!b || !g || !near(m, RANGE * 1.5 + 1500)) continue;
      const to = (x: number, y: number): [number, number] => [m[0]! * x + m[4]! * y + m[12]!, m[1]! * x + m[5]! * y + m[13]!];
      // Buildings: each footprint's rings, filled (holes even–odd).
      ctx.fillStyle = COLORS.building;
      for (let i = 0; i < b.count; i++) {
        if (b.isPart[i]) continue;
        const p0 = b.pointStart[b.ringStart[i]!]!, [x0, y0] = to(b.points[2 * p0]!, b.points[2 * p0 + 1]!);
        if (Math.abs(x0 - o.at[0]) > RANGE * 1.5 || Math.abs(y0 - o.at[1]) > RANGE * 1.5) continue;
        ctx.beginPath();
        for (let r = b.ringStart[i]!; r < b.ringStart[i + 1]!; r++) {
          for (let p = b.pointStart[r]!; p < b.pointStart[r + 1]!; p++) {
            const [x, y] = to(b.points[2 * p]!, b.points[2 * p + 1]!);
            if (p === b.pointStart[r]) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
        ctx.fill("evenodd");
      }
      // Roads: each edge its own width.
      ctx.strokeStyle = COLORS.road;
      ctx.lineCap = ctx.lineJoin = "round";
      for (let e = 0; e < g.edges.count; e++) {
        const p0 = g.edges.pointStart[e]!, p1 = g.edges.pointStart[e + 1]!;
        const [x0, y0] = to(g.points[2 * p0]!, g.points[2 * p0 + 1]!);
        if (Math.abs(x0 - o.at[0]) > RANGE * 3 || Math.abs(y0 - o.at[1]) > RANGE * 3) continue;
        ctx.lineWidth = Math.max(2 / k, 2 * edgeHalfWidth(g, e));
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        for (let p = p0 + 1; p < p1; p++) ctx.lineTo(...to(g.points[2 * p]!, g.points[2 * p + 1]!));
        ctx.stroke();
      }
    }
    // The way there: a wide blue line along the streets.
    if (o.route && o.route.length >= 4) {
      ctx.strokeStyle = COLORS.dest;
      ctx.lineWidth = (5 * devicePixelRatio) / k;
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(o.route[0]!, o.route[1]!);
      for (let i = 2; i + 1 < o.route.length; i += 2) ctx.lineTo(o.route[i]!, o.route[i + 1]!);
      ctx.stroke();
    }
    // Where they're going: a pin, kept inside the map's edge.
    if (o.dest) {
      const [dx, dy] = [o.dest.at[0] - o.at[0], o.dest.at[1] - o.at[1]], inset = 10 * devicePixelRatio;
      const px = Math.max(inset, Math.min(pw - inset, ax + k * (c * dx - s * dy)));
      const py = Math.max(inset, Math.min(ph - inset, ay - k * (s * dx + c * dy)));
      ctx.setTransform(1, 0, 0, 1, px, py);
      ctx.fillStyle = COLORS.dest;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5 * devicePixelRatio;
      ctx.beginPath();
      ctx.arc(0, 0, 5 * devicePixelRatio, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
    // North: a compass in the corner, its red needle and an N pointing that way (the map turns with them).
    const r = 11 * devicePixelRatio, [nx, ny] = [-s, -c];  // north (view y) on the map, in px directions
    ctx.setTransform(1, 0, 0, 1, pw - r - 12 * devicePixelRatio, r + 12 * devicePixelRatio);  // room for its N all round
    ctx.fillStyle = "rgb(20 26 34 / 0.75)";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.fill();
    const needle = (sign: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(sign * nx * r * 0.62, sign * ny * r * 0.62);
      ctx.lineTo(-ny * r * 0.22, nx * r * 0.22);
      ctx.lineTo(ny * r * 0.22, -nx * r * 0.22);
      ctx.closePath();
      ctx.fill();
    };
    needle(1, "#ff5a4a");
    needle(-1, "#e8edf2");
    ctx.fillStyle = "#fff";
    ctx.font = `700 ${8 * devicePixelRatio}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("N", nx * r * 1.45, ny * r * 1.45);
    // Them: the arrow, pointing up (where the camera looks).
    ctx.setTransform(1, 0, 0, 1, ax, ay);
    const a = 7 * devicePixelRatio;
    ctx.fillStyle = COLORS.you;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5 * devicePixelRatio;
    ctx.beginPath();
    ctx.moveTo(0, -a);
    ctx.lineTo(a * 0.7, a * 0.75);
    ctx.lineTo(0, a * 0.35);
    ctx.lineTo(-a * 0.7, a * 0.75);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
