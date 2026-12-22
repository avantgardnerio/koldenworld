// The page's entry: only what comes before the game. A device that can't take it (a phone) gets a note, then sign-in
// (sign-in.ts); once the player is let in, the game (main.ts) loads. It's a separate chunk, under /game/ (vite.config.ts),
// which needs CloudFront's signed cookies like the world does (deploy/app.yml): someone not let in gets the sign-in
// screen and nothing of the game.

import { tooWeak, tooWeakNote } from "./device-check.ts";
import { signedIn } from "./sign-in.ts";

const weak = tooWeak();
const who = await (weak ? tooWeakNote(weak) : Promise.resolve()).then(signedIn);
if (who !== "out") {
  const game = await import("./main.ts");
  await game.begin(who).catch(game.failed);
}
