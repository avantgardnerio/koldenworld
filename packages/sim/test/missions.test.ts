import { describe, expect, it } from "vitest";
import { canDeliver, expand, HEIST, nextBig, PICKUP, pickupJob, UNLOAD, unloadJob, heistCut, heistJob, heistTake, JOB_KINDS, meetLine, NEXT, offerJob, PAY, payout, Rng, type JobKind } from "../src/index.ts";

describe("missions", () => {
  it("barks every slot filled, the amount in a cash job's", () => {
    const rng = new Rng(1);
    for (let k = 0; k < 200; k++) {
      const job = offerJob(rng);
      expect(job.line).not.toMatch(/[{}]/);
      if (job.kind === "cash") {
        expect(job.line).toContain(`$${job.ask}`);
        expect(job.pay).toBeGreaterThanOrEqual(PAY.cash[0] * job.ask - 10);
      } else {
        expect(job.pay).toBeGreaterThanOrEqual(PAY[job.kind][0]);
      }
    }
    expect(meetLine(rng, offerJob(rng), "Loo's Fine Fish")).toContain("Loo's Fine Fish");
    expect(expand(rng, "{nope} {when}")).toMatch(/^\{nope\} \w/);
  });

  it("draws the next kind by the Markov odds on the last", () => {
    const rng = new Rng(2), n = 20_000, after: Record<JobKind, number> = { cash: 0, boost: 0, piece: 0, heist: 0, pickup: 0, unload: 0 };
    for (let k = 0; k < n; k++) after[offerJob(rng, "boost").kind]++;
    for (const kind of JOB_KINDS) expect(after[kind] / n).toBeCloseTo(NEXT.boost[kind], 1);
  });

  it("takes only what was asked; a cash job's deal sometimes goes bad", () => {
    const none = { money: 0, pistol: false, stolenCar: false };
    const cash = { kind: "cash" as const, tier: 1, who: "Lou", contact: "Silva", line: "", ask: 200, pay: 400 };
    expect(canDeliver(cash, none)).toBe(false);
    expect(canDeliver(cash, { ...none, money: 200 })).toBe(true);
    expect(canDeliver({ ...cash, kind: "boost" }, { ...none, money: 1e6 })).toBe(false);
    expect(canDeliver({ ...cash, kind: "boost" }, { ...none, stolenCar: true })).toBe(true);
    expect(canDeliver({ ...cash, kind: "piece" }, { ...none, pistol: true })).toBe(true);
    const rng = new Rng(3), paid = Array.from({ length: 1000 }, () => payout(rng, cash));
    const bad = paid.filter((p) => p === 0).length;
    expect(bad).toBeGreaterThan(100);
    expect(bad).toBeLessThan(300);
    expect(payout(rng, { ...cash, kind: "piece" })).toBe(400);
  });

  it("done, the contact passes them on to a heist, a tier up, bigger each time; the cut owed once held up", () => {
    const rng = new Rng(4), done = offerJob(rng), heist = heistJob(rng, done, "First Bank");
    expect(heist).toMatchObject({ kind: "heist", tier: 2, who: done.contact, contact: done.contact });
    expect(heist.line).toContain(done.who);
    expect(heist.line).toContain("First Bank");
    expect(heist.pay).toBeGreaterThanOrEqual(HEIST.take[0]);
    const next = heistJob(rng, heist, "Second Bank");
    expect(next.tier).toBe(3);
    expect(heistJob(new Rng(5), next, "x").pay).toBeGreaterThan(heistJob(new Rng(5), heist, "x").pay);
    const take = heistTake(rng, heist);
    expect(take).toBeGreaterThanOrEqual(heist.pay);
    heist.ask = heistCut(take);
    expect(heist.ask).toBeCloseTo(HEIST.cut * take, -2);
    const none = { money: 1e6, pistol: true, stolenCar: true };
    expect(canDeliver(heist, none)).toBe(false);  // not held up yet
    expect(canDeliver(heist, { ...none, got: true })).toBe(true);
    expect(canDeliver(heist, { ...none, money: 0, got: true })).toBe(false);
    expect(payout(rng, heist)).toBe(0);
  });

  it("after a heist, mostly a pickup: a plane or a boat into a way in, tier 3 up, paid on delivery", () => {
    const rng = new Rng(6), heist = heistJob(rng, offerJob(rng), "First Bank");
    const after = Array.from({ length: 1000 }, () => nextBig(rng, heist.kind)).filter((k) => k === "pickup").length;
    expect(after).toBeGreaterThan(700);
    expect(nextBig(rng, "cash")).toBe("heist");
    const boat = pickupJob(rng, heist, "Port of Cape Town", true);
    expect(boat).toMatchObject({ kind: "pickup", tier: 3, contact: heist.contact });
    expect(boat.line).toMatch(/boat/);
    expect(boat.line).toContain("Port of Cape Town");
    expect(boat.pay).toBeGreaterThanOrEqual(PICKUP.pay[0]);
    expect(pickupJob(rng, boat, "Morningstar Airfield", false).tier).toBe(4);
    const none = { money: 0, pistol: false, stolenCar: false };
    expect(canDeliver(boat, none)).toBe(false);
    expect(canDeliver(boat, { ...none, got: true })).toBe(true);
    expect(payout(rng, boat)).toBe(boat.pay);
  });

  it("at a port, an unload: a container by its code, so many crates in it, paid a crate", () => {
    const rng = new Rng(7), done = pickupJob(rng, heistJob(rng, offerJob(rng), "Bank"), "Strip", false);
    const job = unloadJob(rng, done, "Port of Cape Town");
    expect(job).toMatchObject({ kind: "unload", tier: 4, contact: done.contact });
    expect(job.box).toMatch(/^[A-Z]{3}U \d{6} \d$/);
    expect(job.line).toContain("Port of Cape Town");
    expect(job.ask).toBeGreaterThanOrEqual(UNLOAD.crates[0]);
    expect(job.ask).toBeLessThanOrEqual(UNLOAD.crates[1]);
    const none = { money: 0, pistol: false, stolenCar: false };
    expect(canDeliver(job, { ...none, crates: job.ask - 1 })).toBe(false);
    expect(canDeliver(job, { ...none, crates: job.ask })).toBe(true);
    expect(payout(rng, job)).toBe(job.pay);
  });
});
