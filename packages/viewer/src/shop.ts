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
}

export class Shop {
  private el: HTMLElement;
  private title: HTMLElement;
  private balance: HTMLElement;
  private list: HTMLElement;
  private goods: Good[] = [];
  private hooks: ShopHooks;
  isOpen = false;

  constructor(hooks: ShopHooks) {
    this.hooks = hooks;
    this.el = document.createElement("div");
    this.el.id = "shop";
    this.el.hidden = true;
    this.el.innerHTML = `<div class="panel"><h1></h1><p class="balance"></p><ul class="goods"></ul>
      <div class="buttons"><button class="done">Done</button></div></div>`;
    document.body.append(this.el);
    this.title = this.el.querySelector("h1")!;
    this.balance = this.el.querySelector(".balance")!;
    this.list = this.el.querySelector(".goods")!;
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

  /** The counter of `store`, selling `goods`. */
  open(store: string, goods: Good[]): void {
    this.isOpen = true;
    this.el.hidden = false;
    this.title.textContent = store;
    this.goods = goods;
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
    this.balance.innerHTML = `<b>vonmo</b> $${money.toLocaleString()}`;
    this.list.replaceChildren(...this.goods.map((g) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="name"></span><span class="price">$${g.price.toLocaleString()}</span><button>Buy</button>`;
      li.querySelector(".name")!.textContent = g.name;
      const button = li.querySelector("button")!, have = this.hooks.owned(g);
      button.disabled = have || money < g.price;
      if (have) button.textContent = "In your bag";
      button.addEventListener("click", () => {
        if (this.hooks.buy(g)) this.show();
      });
      return li;
    }));
  }
}
