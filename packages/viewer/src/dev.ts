// The developer panel (F2): what each part of a frame costs, and switches to
// turn parts off to see what that buys. The frame calls start() as it begins and
// mark(name) after each part: a part's time is since the mark before it (CPU
// only: WebGL draws are queued, so the GPU's share shows as the frame's time
// less the CPU's). Each part shows its average and its worst frame in the last
// second (uneven frames, felt as jerks, show as a worst far above the average).
// Work outside the frames (cells arriving) shows as the browser's long tasks
// between them. With the panel open and the browser offering GPU timer queries,
// each part's GPU time too (read back a few frames later): GPU time small but
// frames long means the wait is past us (the compositor, the driver, the OS). on(name) says whether a part is switched on; the switches stay
// off across reloads (this browser only).

/** The parts, in frame order, as the frame marks them. */
export const PARTS = [
  "player", "sky", "streaming", "lamps", "shadows", "ground", "buildings", "trees", "leaves", "massing", "signs", "shops", "traffic sim", "traffic poses", "police",
  "cars draw", "player draw", "people sim", "people draw", "vagrants", "aircraft", "clouds", "contrails", "effects",
  "graph", "god rays", "paint", "instruments", "phone & route", "sound",
] as const;
export type Part = (typeof PARTS)[number];

/** Parts only measured: switching them off would stop the world (which cells load, which are seen). */
const MEASURED_ONLY = new Set<string>(["streaming"]);
/** Long tasks: the main thread busy this long (ms) at once, as the browser reports them. */
const LONG = 50;

const KEY = "dev.off";
/** Smoothing: each frame moves a part's average this much of the way to its time. */
const SMOOTH = 0.05;
/** The panel's numbers redrawn this often (ms); worst frames kept over this long (ms). */
const REDRAW = 250, WORST = 1000;

export class DevPanel {
  private el: HTMLElement;
  private rows = new Map<Part, { ms: HTMLElement; worst: HTMLElement; gpu: HTMLElement; gpuWorst: HTMLElement; bar: HTMLElement }>();
  private off: Set<string>;
  private avg = new Float64Array(PARTS.length);
  // Worst over the window being filled, and over the last one (shown).
  private worst = new Float64Array(PARTS.length);
  private shown = new Float64Array(PARTS.length);
  private index = new Map<string, number>(PARTS.map((p, i) => [p, i]));
  private at = 0;
  private frameStart = 0;
  private cpu = 0;
  private frame = 0;
  private worstFrame = 0;
  private shownFrame = 0;
  private lastStart = 0;
  private drawnAt = 0;
  private windowAt = 0;
  private total: HTMLElement;
  private outside: HTMLElement;
  private gpuLine: HTMLElement;
  // The last frames' work (start, end ms), to tell long tasks of ours from others; those others in this second, and
  // the last.
  private frames: [number, number][] = [];
  private between = 0;
  private betweenWorst = 0;
  private shownBetween = 0;
  private shownBetweenWorst = 0;
  // GPU time: the timer query running (−1 part: none), those ended and waiting for their result (by frame), spare ones;
  // per part average and worst (this second, last second), and per frame.
  private gl: WebGL2RenderingContext;
  private timer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private running: WebGLQuery | null = null;
  private waiting: { queries: WebGLQuery[]; parts: number[] }[] = [];
  private spare: WebGLQuery[] = [];
  private thisFrame: { queries: WebGLQuery[]; parts: number[] } | null = null;
  private gpuAvg = new Float64Array(PARTS.length);
  private gpuWorst = new Float64Array(PARTS.length);
  private gpuShown = new Float64Array(PARTS.length);
  private gpuFrame = 0;
  private gpuFrameWorst = 0;
  private gpuFrameShown = 0;
  isOpen = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    let saved: string[] = [];
    try {
      saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[];
    } catch { /* no storage: all on */ }
    this.off = new Set(saved);
    this.el = document.createElement("div");
    this.el.id = "dev";
    this.el.hidden = true;
    this.el.innerHTML = `<h1>Developer <small>F2 · Esc frees the mouse to click</small></h1><p class="total"></p>
      <p class="total outside"></p><p class="total gpu"></p>
      <table><tr><th></th><th>cpu avg</th><th>worst</th><th>gpu avg</th><th>worst</th><th></th></tr></table>`;
    this.total = this.el.querySelector(".total")!;
    this.outside = this.el.querySelector(".outside")!;
    this.gpuLine = this.el.querySelector(".gpu")!;
    this.watchLongTasks();
    const table = this.el.querySelector("table")!;
    for (const p of PARTS) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td><label><input type="checkbox"> <span></span></label></td><td class="ms"></td><td class="ms worst"></td>` +
        `<td class="ms"></td><td class="ms worst"></td><td><div class="bar"></div></td>`;
      const box = tr.querySelector("input")!;
      tr.querySelector("span")!.textContent = p;
      box.checked = !this.off.has(p);
      box.disabled = MEASURED_ONLY.has(p);
      box.addEventListener("change", () => {
        if (box.checked) this.off.delete(p);
        else this.off.add(p);
        try {
          localStorage.setItem(KEY, JSON.stringify([...this.off]));
        } catch { /* not kept */ }
      });
      table.append(tr);
      const [ms, worst, gpu, gpuWorst] = tr.querySelectorAll<HTMLElement>(".ms");
      this.rows.set(p, { ms: ms!, worst: worst!, gpu: gpu!, gpuWorst: gpuWorst!, bar: tr.querySelector(".bar")! });
    }
    document.body.append(this.el);
    addEventListener("keydown", (e) => {
      if (e.code !== "F2" || e.repeat) return;
      e.preventDefault();
      this.isOpen = !this.isOpen;
      this.el.hidden = !this.isOpen;
    });
  }

  /** Whether a part is switched on. */
  on(part: Part): boolean {
    return MEASURED_ONLY.has(part) || !this.off.has(part);
  }

  /**
   * Long tasks outside the frames (cells arriving: decoded, meshed, uploaded; anything else on the main thread):
   * counted and the worst kept, per second.
   */
  private watchLongTasks(): void {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          // Ours: overlapping a frame's own work.
          const end = e.startTime + e.duration;
          if (this.frames.some(([a, b]) => e.startTime < b && end > a)) continue;
          this.between++;
          this.betweenWorst = Math.max(this.betweenWorst, e.duration);
        }
      }).observe({ type: "longtask", buffered: false });
    } catch { /* not reported in this browser */ }
  }

  /** A frame begins. */
  start(): void {
    const now = performance.now();
    if (this.lastStart > 0) {
      const t = now - this.lastStart;
      this.frame += (t - this.frame) * SMOOTH;
      this.worstFrame = Math.max(this.worstFrame, t);
    }
    if (now - this.windowAt > WORST) {
      this.shown.set(this.worst);
      this.worst.fill(0);
      [this.shownFrame, this.worstFrame, this.windowAt] = [this.worstFrame, 0, now];
      [this.shownBetween, this.shownBetweenWorst, this.between, this.betweenWorst] = [this.between, this.betweenWorst, 0, 0];
      this.gpuShown.set(this.gpuWorst);
      this.gpuWorst.fill(0);
      [this.gpuFrameShown, this.gpuFrameWorst] = [this.gpuFrameWorst, 0];
    }
    this.lastStart = this.frameStart = this.at = now;
    // A frame that never ended (the menu came up): its timing dropped.
    if (this.running) this.stopQuery();
    if (this.thisFrame) this.spare.push(...this.thisFrame.queries);
    this.thisFrame = null;
    if (this.isOpen && this.timer) {
      this.thisFrame = { queries: [], parts: [] };
      this.startQuery();
    }
  }

  /** A part is done: its time is since the last mark (or the start). */
  mark(part: Part): void {
    const now = performance.now(), i = this.index.get(part)!, t = now - this.at;
    this.avg[i]! += (t - this.avg[i]!) * SMOOTH;
    this.worst[i] = Math.max(this.worst[i]!, t);
    this.at = now;
    if (this.running && this.thisFrame) {
      this.thisFrame.queries.push(this.running);
      this.thisFrame.parts.push(i);
      this.stopQuery();
      this.startQuery();
    }
  }

  private startQuery(): void {
    this.running = this.spare.pop() ?? this.gl.createQuery()!;
    this.gl.beginQuery(this.timer!.TIME_ELAPSED_EXT, this.running);
  }

  /** Ends the query running (its result kept only if mark took it). */
  private stopQuery(): void {
    this.gl.endQuery(this.timer!.TIME_ELAPSED_EXT);
    const q = this.running!;
    this.running = null;
    if (!this.thisFrame?.queries.includes(q)) this.spare.push(q);
  }

  /** Frames whose GPU times have come back: into the averages and worsts (all dropped if the GPU's clock jumped). */
  private readGpu(): void {
    const gl = this.gl;
    if (this.timer && gl.getParameter(this.timer.GPU_DISJOINT_EXT)) {
      for (const f of this.waiting) this.spare.push(...f.queries);
      this.waiting.length = 0;
      return;
    }
    while (this.waiting.length) {
      const f = this.waiting[0]!, last = f.queries[f.queries.length - 1];
      if (last && !gl.getQueryParameter(last, gl.QUERY_RESULT_AVAILABLE)) break;
      this.waiting.shift();
      let sum = 0;
      f.queries.forEach((q, k) => {
        const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6, i = f.parts[k]!;
        this.gpuAvg[i]! += (ms - this.gpuAvg[i]!) * SMOOTH;
        this.gpuWorst[i] = Math.max(this.gpuWorst[i]!, ms);
        sum += ms;
        this.spare.push(q);
      });
      this.gpuFrame += (sum - this.gpuFrame) * SMOOTH;
      this.gpuFrameWorst = Math.max(this.gpuFrameWorst, sum);
    }
  }

  /** The frame's CPU work is done: the panel shows it, now and then. */
  end(): void {
    const now = performance.now();
    if (this.running) this.stopQuery();
    if (this.thisFrame) this.waiting.push(this.thisFrame);
    this.thisFrame = null;
    this.readGpu();
    this.cpu += (now - this.frameStart - this.cpu) * SMOOTH;
    this.frames.push([this.frameStart, now]);
    if (this.frames.length > 120) this.frames.shift();
    if (!this.isOpen || now - this.drawnAt < REDRAW) return;
    this.drawnAt = now;
    const top = Math.max(1, ...this.avg, ...this.gpuAvg);
    PARTS.forEach((p, i) => {
      const row = this.rows.get(p)!, ms = this.avg[i]!, on = this.on(p);
      row.ms.textContent = on ? ms.toFixed(2) : "off";
      row.worst.textContent = on ? this.shown[i]!.toFixed(1) : "";
      row.gpu.textContent = on && this.timer ? this.gpuAvg[i]!.toFixed(2) : "";
      row.gpuWorst.textContent = on && this.timer ? this.gpuShown[i]!.toFixed(1) : "";
      row.bar.style.width = `${(100 * Math.max(ms, this.gpuAvg[i]!)) / top}%`;
    });
    this.gpuLine.textContent = this.timer
      ? `GPU per frame ${this.gpuFrame.toFixed(1)} ms, worst ${this.gpuFrameShown.toFixed(0)} ms (the rest of a long frame: waiting past us)`
      : "GPU timing: not offered by this browser (EXT_disjoint_timer_query_webgl2)";
    this.total.textContent = `frame ${this.frame.toFixed(1)} ms (${this.frame > 0 ? (1000 / this.frame).toFixed(0) : "–"} fps), ` +
      `worst ${this.shownFrame.toFixed(0)} ms · CPU ${this.cpu.toFixed(1)} ms · GPU & waiting ${Math.max(0, this.frame - this.cpu).toFixed(1)} ms`;
    this.outside.textContent = `between frames (cells arriving, anything else over ${LONG} ms): ${this.shownBetween} in the last second` +
      `${this.shownBetween ? `, worst ${this.shownBetweenWorst.toFixed(0)} ms` : ""}`;
  }
}
