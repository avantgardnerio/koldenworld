// The car radio: on while driving, off on foot or flying. Its stations and songs are the radio's library
// (deploy/radio-library.sh, /world/radio/v<RADIO_VERSION>/: catalog.json and the mp3s). Each station is live: its
// songs loop in their order on the wall clock, from a point of its own, so tuning in lands mid-song, where anyone
// tuning in now would, and coming back to it later it's moved on. R while driving tunes to the next station (after
// the last, off). Songs are fetched whole and decoded, then played through the game's audio context (audio.ts).

import { audioContext } from "./audio.ts";

export const RADIO_VERSION = 1;
const ROOT = `/world/radio/v${RADIO_VERSION}/`;
/** How loud, of full scale. */
const VOLUME = 0.45;

interface Song {
  file: string;
  title: string;
  city: string;
  seconds: number;
}

interface Station {
  id: string;
  name: string;
  songs: Song[];
}

export class Radio {
  /** The station tuned to: an index into the catalog's; the catalog's length: off; -1: none yet (picked at random). */
  private tuned = -1;
  private on = false;
  private catalog?: Promise<Station[]>;
  private playing?: { source: AudioBufferSourceNode; gain: GainNode };
  /** Bumped whenever what should be playing changes, so a song still loading for an older choice isn't played. */
  private turn = 0;

  /** Tells the player what's on (a station's name and the song, or "Radio off"). */
  private show: (text: string) => void;

  constructor(show: (text: string) => void) {
    this.show = show;
  }

  /** Each frame: on while driving, else off. Getting in starts the station it was left on. */
  driving(yes: boolean): void {
    if (yes === this.on) return;
    this.on = yes;
    if (yes) void this.play(true);
    else this.stop();
  }

  /** The next station, or off after the last. */
  async next(): Promise<void> {
    if (!this.on) return;
    const stations = await this.stations();
    this.tuned = (this.tuned + 1) % (stations.length + 1);
    await this.play(true);
  }

  /** The station tuned to, from where it is now on the wall clock; `tell`: say what's on. */
  private async play(tell: boolean): Promise<void> {
    this.stop();
    const turn = this.turn, stations = await this.stations();
    if (this.tuned < 0) this.tuned = Math.floor(Math.random() * stations.length);
    const station = stations[this.tuned];
    if (!station) {
      if (tell) this.show("Radio off");
      return;
    }
    const asked = Date.now() / 1000, { song, offset } = live(station, asked);
    if (tell) this.show(`${station.name}: “${song.title}”`);
    const c = audioContext(), buffer = await fetch(ROOT + song.file).then((r) => {
      if (!r.ok) throw new Error(`${song.file}: ${r.status}`);
      return r.arrayBuffer();
    }).then((b) => c.decodeAudioData(b)).catch((e) => console.warn("radio:", e));
    if (!buffer || turn !== this.turn) return;
    // What it took to load is time gone on the air too.
    const late = Date.now() / 1000 - asked;
    const source = c.createBufferSource(), gain = c.createGain();
    source.buffer = buffer;
    gain.gain.value = VOLUME;
    source.connect(gain).connect(c.destination);
    source.onended = () => {
      if (turn === this.turn) void this.play(false);
    };
    source.start(0, Math.min(offset + late, buffer.duration));
    this.playing = { source, gain };
  }

  private stop(): void {
    this.turn++;
    const p = this.playing;
    this.playing = undefined;
    if (!p) return;
    p.source.onended = null;
    p.source.stop();
    p.source.disconnect();
    p.gain.disconnect();
  }

  private stations(): Promise<Station[]> {
    this.catalog ??= fetch(ROOT + "catalog.json")
      .then((r) => (r.ok ? r.json() : { stations: [] }))
      .then((c: { stations: Station[] }) => c.stations.filter((s) => s.songs.length > 0));
    return this.catalog;
  }
}

/**
 * Where a station is at `now` (s since 1970): the song on, and how far into it. Its songs loop
 * in order, the loop shifted by a point of the station's own (from its id), so stations aren't in step.
 */
function live(station: Station, now: number): { song: Song; offset: number } {
  const loop = station.songs.reduce((sum, s) => sum + s.seconds, 0);
  let t = (now + hash(station.id)) % loop;
  for (const song of station.songs) {
    if (t < song.seconds) return { song, offset: t };
    t -= song.seconds;
  }
  return { song: station.songs[0]!, offset: 0 };
}

/** A station's own point in the loop, s (a string hash, FNV-1a). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
