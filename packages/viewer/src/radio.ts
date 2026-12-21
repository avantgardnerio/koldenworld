// The car radio: playing the car's station while driving (tune: a car's is its owner's, sim's radio.ts), off on foot
// or flying. Its stations and songs are the radio's library (deploy/radio-library.sh, /world/radio/v<RADIO_VERSION>/:
// catalog.json and the mp3s), found by the sim's station ids. Each station is live: its songs loop in their order on
// the wall clock, from a point of its own, so tuning in lands mid-song, where anyone tuning in now would, and coming
// back to it later it's moved on. Songs are fetched whole and decoded, then played through the game's audio context
// (audio.ts).

import { STATIONS } from "@game/sim";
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
  /** The station playing (sim's STATIONS; past them: off); undefined: not in a car. */
  private tuned: number | undefined;
  private catalog?: Promise<Map<string, Station>>;
  private playing?: { source: AudioBufferSourceNode; gain: GainNode };
  /** Bumped whenever what should be playing changes, so a song still loading for an older choice isn't played. */
  private turn = 0;
  /** Tells the player what's on (a station's name and the song, or "Radio off"). */
  private show: (text: string) => void;

  constructor(show: (text: string) => void) {
    this.show = show;
  }

  /** Each frame: the car's station (sim's STATIONS; RADIO_OFF: off), or undefined when not driving. */
  tune(station: number | undefined): void {
    if (station === this.tuned) return;
    this.tuned = station;
    this.stop();
    if (station !== undefined) void this.play(station, true);
  }

  /** `station`, from where it is now on the wall clock; `tell`: say what's on. */
  private async play(index: number, tell: boolean): Promise<void> {
    const turn = this.turn, id = STATIONS[index], station = id && (await this.stations()).get(id);
    if (turn !== this.turn) return;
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
      if (turn !== this.turn) return;
      this.stop();
      void this.play(index, false);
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

  /** The library's stations with songs, by id. */
  private stations(): Promise<Map<string, Station>> {
    this.catalog ??= fetch(ROOT + "catalog.json")
      .then((r) => (r.ok ? r.json() : { stations: [] }))
      .then((c: { stations: Station[] }) => new Map(c.stations.filter((s) => s.songs.length > 0).map((s) => [s.id, s])));
    return this.catalog;
  }
}

/**
 * Where a station is at `now` (s since 1970): the song on, and how far into it. Its songs loop in order, the loop
 * shifted by a point of the station's own (from its id), so stations aren't in step.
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
