// Sign-in with Google (the server's auth.rs): before the game starts, /auth/me says who's signed in. A 401 means sign-in
// is on and nobody is: a screen with the Google button, which comes back here (same place, same query). A 403 is a
// player not let in yet (invite only): the same screen, saying so, with a way to sign out. Anything else
// (a player, null for a server without sign-in, or no server at all, as in the hermetic e2e test) lets the game start;
// a player gets their name and a sign-out link in the footer. The screen's background is a promo shot (promo.ts), a different one
// each time: any picture in assets/promo/.
//
// CloudFront's cookies last an hour (so a ban bites within one); /auth/me renews them, every RENEW while the game runs
// and as soon as a tab that slept longer comes back. If renewal says 401 (signed out, or banned) or 403 (let in no
// longer), the page reloads to the sign-in screen.

/** The sign-in screen's backgrounds (and the place picker's), by URL: every promo shot (Vite finds them when it builds). */
const BACKGROUNDS = Object.values(import.meta.glob<string>("../assets/promo/*.jpg", { eager: true, query: "?url", import: "default" }));

/** How often the cookies are renewed: well inside their hour. */
const RENEW_MS = 20 * 60_000;

/**
 * Who's playing: "out" while the sign-in screen is up (the game mustn't start), "in" for a signed-in player, "open"
 * where there's no sign-in.
 */
export async function signedIn(): Promise<"out" | "in" | "open"> {
  let answer: Response;
  try {
    answer = await fetch("/auth/me", { credentials: "same-origin" });
  } catch {
    return "open";  // no server to ask: nothing to sign in to
  }
  if (answer.status === 401) {
    showSignIn();
    return "out";
  }
  if (answer.status === 403) {
    const player = (await answer.json().catch(() => null)) as { email?: string } | null;
    showAwaiting(player?.email ?? "");
    return "out";
  }
  if (!answer.ok) return "open";
  const player = (await answer.json().catch(() => null)) as { name?: string; email?: string } | null;
  if (!player) return "open";
  showPlayer(player.name ?? player.email ?? "signed in");
  keepRenewing();
  return "in";
}

/** Puts a promo shot, picked at random, behind a full-screen page. */
export function promoBackground(screen: HTMLElement): void {
  const background = BACKGROUNDS[Math.floor(Math.random() * BACKGROUNDS.length)];
  if (background) screen.style.backgroundImage = `url(${background})`;
}

function keepRenewing(): void {
  let renewed = Date.now();
  const renew = async (): Promise<void> => {
    renewed = Date.now();
    const answer = await fetch("/auth/me", { credentials: "same-origin" }).catch(() => null);
    if (answer?.status === 401 || answer?.status === 403) location.reload();
  };
  setInterval(() => void renew(), RENEW_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - renewed > RENEW_MS) void renew();
  });
}

function showSignIn(): void {
  const then = location.pathname + location.search + location.hash;
  const screen = document.createElement("div");
  screen.id = "sign-in";
  promoBackground(screen);
  const title = document.createElement("h1");
  title.textContent = "koldenworld";
  const button = document.createElement("a");
  button.href = `/auth/google?then=${encodeURIComponent(then)}`;
  button.textContent = "Sign in with Google";
  screen.append(title, button);
  document.body.append(screen);
}

/** Signed in but not let in yet: who as, and a way to sign out (to try another account). */
function showAwaiting(email: string): void {
  const screen = document.createElement("div");
  screen.id = "sign-in";
  promoBackground(screen);
  const title = document.createElement("h1");
  title.textContent = "koldenworld";
  const note = document.createElement("p");
  note.textContent = email ? `Awaiting invite (${email})` : "Awaiting invite";
  const out = document.createElement("a");
  out.href = "/auth/logout";
  out.textContent = "Sign out";
  screen.append(title, note, out);
  document.body.append(screen);
}

function showPlayer(name: string): void {
  const footer = document.querySelector("footer");
  if (!footer) return;
  const out = document.createElement("a");
  out.href = "/auth/logout";
  out.textContent = "sign out";
  footer.append(` · ${name} (`, out, ")");
}
