// A store's counter: talking to whoever's behind it (a click, as with a
// street sign) opens what they sell, the game paused under it: each good, its
// price, and Buy (greyed out when their Vonmo balance won't cover it). Buying
// takes the money and puts the good in their backpack, and the counter stays
// open for more; Done (or Esc) goes back to the game.

import type { Good } from "@game/sim";

export interface ShopHooks {
  /** Their balance, $. */
  money(): number;
  /** Buys a good: whether they could. */
  buy(good: Good): boolean;
  /** Whether they've one already (and won't want another). */
  owned(good: Good): boolean;
  /** Back to the game (taking the mouse again). */
  done(): void;
  /** Paying in cash (the grid down), not Vonmo. */
  cash?(): boolean;
  /** A grocer's: the pantry's bars (each one's share of its goal) and what to buy next. */
  pantry?(here: Good[]): { bars: { name: string; share: number }[]; nudge: string };
}

export class Shop {
  private el: HTMLElement;
  private title: HTMLElement;
  private balance: HTMLElement;
  private list: HTMLElement;
  private pantryEl: HTMLElement;
  private goods: Good[] = [];
  private grocer = false;
  private here?: Set<Good>;
  private hooks: ShopHooks;
  isOpen = false;

  constructor(hooks: ShopHooks) {
    this.hooks = hooks;
    this.el = document.createElement("div");
    this.el.id = "shop";
    this.el.hidden = true;
    this.el.innerHTML = `<div class="panel"><h1></h1><p class="balance"></p><div class="pantry" hidden><p class="nudge"></p>
      <div class="bars"></div></div><ul class="goods"></ul><div class="buttons"><button class="done">Done</button></div></div>`;
    document.body.append(this.el);
    this.title = this.el.querySelector("h1")!;
    this.balance = this.el.querySelector(".balance")!;
    this.list = this.el.querySelector(".goods")!;
    this.pantryEl = this.el.querySelector(".pantry")!;
    this.el.querySelector(".done")!.addEventListener("click", () => this.close());
    this.el.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.code === "Escape") this.close();
    });
    // Esc here is theirs, before anything else hears it (the menu would open on it).
    addEventListener("keydown", (e) => {
      if (!this.isOpen || e.code !== "Escape") return;
      e.stopPropagation();
      this.close();
    }, true);
  }

  /**
   * The counter of `store`, selling `goods` (a grocer's: the pantry's bars over them); `here`, if given, those it has
   * (the rest listed, not to be had: not carried, or sold out).
   */
  open(store: string, goods: Good[], grocer = false, here?: Good[]): void {
    this.here = here && new Set(here);
    this.isOpen = true;
    this.el.hidden = false;
    this.title.textContent = store;
    this.goods = goods;
    this.grocer = grocer;
    this.show();
  }

  private close(): void {
    this.isOpen = false;
    this.el.hidden = true;
    this.hooks.done();
  }

  /** The goods, each buyable or not by what they've got. */
  private show(): void {
    const money = this.hooks.money();
    this.balance.innerHTML = `<b>${this.hooks.cash?.() ? "cash" : "vonmo"}</b> $${money.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
    // The pantry: a bar a nutrient (red under half, amber under all, green met), what to buy next over them.
    const pantry = this.grocer ? this.hooks.pantry?.(this.goods.filter((g) => !this.here || this.here.has(g))) : undefined;
    this.pantryEl.hidden = !pantry;
    if (pantry) {
      this.pantryEl.querySelector(".nudge")!.textContent = pantry.nudge;
      this.pantryEl.querySelector(".bars")!.replaceChildren(...pantry.bars.map((b) => {
        const row = document.createElement("div"), pct = Math.min(1, b.share) * 100;
        row.className = "bar";
        row.innerHTML = `<span class="label"></span><span class="track"><span class="fill"></span></span><span class="pct"></span>`;
        row.querySelector(".label")!.textContent = b.name;
        const fill = row.querySelector<HTMLElement>(".fill")!;
        fill.style.width = `${pct}%`;
        fill.style.background = b.share >= 1 ? "#5fcf6f" : b.share >= 0.5 ? "#e0b040" : "#e05a4a";
        row.querySelector(".pct")!.textContent = `${Math.round(b.share * 100)}%`;
        return row;
      }));
    }
    this.list.replaceChildren(...this.goods.map((g) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="name"></span><span class="price">$${g.price.toLocaleString()}</span><button>Buy</button>`;
      li.querySelector(".name")!.textContent = g.name;
      const button = li.querySelector("button")!, have = this.hooks.owned(g), gone = !!this.here && !this.here.has(g);
      button.disabled = have || gone || money < g.price;
      if (have) button.textContent = "In your bag";
      else if (gone) {
        button.textContent = "Not available";
        li.classList.add("gone");
      }
      button.addEventListener("click", () => {
        if (this.hooks.buy(g)) this.show();
      });
      return li;
    }));
  }
}
