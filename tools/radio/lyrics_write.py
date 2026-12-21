# Writes one original song's lyrics from a format's profile (lyrics_profile.py) with the local LLM (llama-server),
# fitted for ACE-Step to perform on the beat: the format's usual form (its profile's most common shape and section
# lengths), every line one bar (STYLES' syllables; ad-libs in parentheses left out, ACE-Step sings those as background
# vocals), no stray sections or markup. Writes <out>.txt (title and lyrics) and <out>.json (what radio_song.py needs).
#   python3 -I lyrics_write.py <profile.json> <out> [seed] [sound]
# Exits 3, writing nothing, when the model won't fit a section even roughly (USABLE): try another seed.
# The model sees the profile's statistics and vocabulary, never a real song's lines. Real car brands become the game's.
import json
import os
import random
import re
import sys
import urllib.request

SERVER = os.environ.get("LLAMA_SERVER", "http://127.0.0.1:8090") + "/v1/chat/completions"
# The game's cars (packages/world/src/cars.ts), by what they say about whoever drives them.
FLASH = ["WMB V5", "Christer 400", "Dodger Chaser", "Landroamer RoveRanger", "Chevronet Exurban"]
TRUCKS = ["Forde F-160", "Chevronet Tahoma", "Chevronet Exurban"]
EVERYDAY = ["Toyoka Camrey", "Hondo Civvic", "Toyoka RAV5", "Subaroo Crosstrack", "Forde Explorator"]
MUSCLE = ["Forde Stallion", "Dodger Chaser", "Christer 400"]
# Each format: who performs it, where they're from, what they drive, syllables per bar, and ACE-Step's caption and BPM.
STYLES = {
    "rap-en": dict(performer="rapper", cities=["Atlanta", "Houston", "Memphis", "Chicago", "Detroit", "Miami",
                   "Compton", "Oakland", "Brooklyn", "New Orleans"], cars=FLASH, syllables=(7, 11), bpm=90,
                   caption="hip hop, trap rap, male rapper, confident aggressive flow, heavy 808 bass, crisp hi-hats, "
                           "dark synth melody, chanted hook"),
    "country-en": dict(performer="singer", cities=["Nashville", "Knoxville", "Lubbock", "Tulsa", "Macon",
                       "Bakersfield", "Muskogee", "Shreveport"], cars=TRUCKS, syllables=(6, 10), bpm=100,
                       caption="modern country, male vocals with a twang, acoustic guitar, telecaster licks, "
                               "pedal steel, steady drums, singalong chorus"),
    "rnb-en": dict(performer="singer", cities=["Atlanta", "Detroit", "Los Angeles", "Houston", "Philadelphia",
                   "Charlotte"], cars=FLASH, syllables=(6, 10), bpm=75,
                   caption="contemporary R&B, smooth sultry vocals, slow jam, lush keys, finger snaps, deep bass, "
                           "layered harmonies"),
    "pop-en": dict(performer="singer", cities=["Los Angeles", "New York", "Miami", "Las Vegas", "Austin"],
                   cars=EVERYDAY + FLASH[:2], syllables=(6, 9), bpm=118,
                   caption="upbeat pop, catchy female vocals, bright synths, punchy drums, big chorus hook"),
    "classic-rock-en": dict(performer="rock singer", cities=["Detroit", "Cleveland", "Jacksonville", "San Francisco",
                            "Bakersfield", "Asbury Park"], cars=MUSCLE, syllables=(6, 10), bpm=120,
                            caption="1970s classic rock, crunchy electric guitar riffs, raspy male vocals, Hammond "
                                    "organ, live drums, guitar solo"),
    "alt-rock-en": dict(performer="rock singer", cities=["Seattle", "Portland", "Denver", "Minneapolis", "Chicago"],
                        cars=EVERYDAY, syllables=(6, 10), bpm=130,
                        caption="alternative rock, distorted guitars, driving bass, emotional male vocals, loud "
                                "anthemic chorus"),
    "classic-soul-en": dict(performer="soul singer", cities=["Detroit", "Memphis", "Philadelphia", "Chicago"],
                            cars=MUSCLE, syllables=(6, 9), bpm=105,
                            caption="1960s Motown soul, horn section, tambourine, walking bass, gospel-tinged lead "
                                    "vocals, backing vocal harmonies"),
    "christian-en": dict(performer="worship leader", cities=["Nashville", "Dallas", "Atlanta", "Colorado Springs",
                         "Orlando"], cars=EVERYDAY, syllables=(6, 9), bpm=72,
                         caption="contemporary Christian worship, piano, swelling electric guitars, heartfelt vocals, "
                                 "congregational singalong chorus"),
    "latin-urban-es": dict(performer="reggaetonero", cities=["San Juan", "Bayamón", "Carolina", "Medellín", "Miami",
                           "el Bronx"], cars=FLASH, syllables=(7, 12), bpm=92,
                           caption="reggaeton, dembow beat, latin urban, male vocals in Spanish, deep bass, "
                                   "catchy perreo hook"),
    "regional-mexican-es": dict(performer="cantante de corridos", cities=["Culiacán", "Tijuana", "Los Ángeles",
                                "Phoenix", "Chihuahua", "Mexicali"], cars=TRUCKS + FLASH[:1], syllables=(10, 18),
                                bpm=0, caption="corridos tumbados, regional Mexican, requinto guitar, acoustic "
                                               "guitar, tuba, male vocals in Spanish"),
    # Not on the radio (user, 2026-12-20): ACE-Step can't do these scenes (an American voice over generic rock, no
    # Cockney, nothing Celtic), and the user won't have bad imitations of the genres they love. Kept for the record.
    # Scenes whose songs on Genius mostly lack section headers: their form given, not measured.
    "outlaw-country-en": dict(performer="outlaw country singer", cities=["Austin", "Luckenbach", "Bakersfield",
                              "Lubbock", "Muscle Shoals", "Harlan County"], cars=TRUCKS + MUSCLE[:1],
                              syllables=(6, 10), bpm=96,
                              form=[("Verse 1", 8), ("Chorus", 4), ("Verse 2", 8), ("Chorus", 4), ("Verse 3", 8),
                                    ("Chorus", 4)],
                              caption=[
                                  "outlaw country, gritty baritone male vocals, twangy telecaster, upright bass, "
                                  "train beat drums, pedal steel, honky-tonk piano",
                                  "Western swing, honky-tonk, rockabilly, juke joint, nasal hiccuping male vocals, slap "
                                  "upright bass, lap steel guitar, hollow-body electric guitar, muted trumpet, no drums",
                                  "cowpunk, outlaw country, snarling male vocals, fast fiddle, banjo, distorted guitar, "
                                  "pounding drums, rowdy drunken singalong"]),
    # Oi! is sung in Cockney, always: London bands, lyrics spelled as spoken, a Cockney voice.
    "oi-punk-en": dict(performer="oi! band", cities=["Canning Town", "West Ham", "Bermondsey", "Millwall", "Hackney",
                       "Plaistow", "Bethnal Green", "Stepney"], cars=EVERYDAY[:2] + MUSCLE[:1], syllables=(5, 9),
                       bpm=170, form=[("Verse 1", 8), ("Chorus", 4), ("Verse 2", 8), ("Chorus", 4), ("Chorus", 4)],
                       dialect="Cockney, East London working-class speech, spelled the way it's said so a singer "
                               "says it that way: dropped h's ('ome, 'ard, 'ere), dropped g's, glottal stops "
                               "(wa'er, bo'le), 'innit', 'wot', 'mate', 'geezer', 'bruv', 'guv'nor', 'boozer', "
                               "'bovver', 'aggro', 'ain't', 'me' for 'my', and now and then rhyming slang "
                               "(apples and pears, boat race, dog and bone, brown bread). Never American",
                       caption="street punk, punk rock, oi, raw shouted male vocals in a thick East End Cockney "
                               "accent, gang vocals chanting the chorus, distorted power chords, pounding drums, "
                               "football terrace singalong"),
    "celtic-punk-en": dict(performer="Celtic punk band", cities=["Boston", "Dublin", "London's Kilburn", "Chicago",
                           "Belfast", "Galway"], cars=EVERYDAY[:2] + TRUCKS[:1], syllables=(6, 10), bpm=150,
                           form=[("Verse 1", 8), ("Chorus", 4), ("Verse 2", 8), ("Chorus", 4), ("Verse 3", 8),
                                 ("Chorus", 4)],
                           dialect="Irish English, the way a Dublin or Boston-Irish pub singer talks: 'ye', 'yer', "
                                   "'me' for 'my', 'auld', 'o'', 'lads', 'sure', 'grand', 'eejit', 'feckin'', "
                                   "'craic', 'the drink', 'the jacks'; a chorus the whole pub roars, its hook line "
                                   "repeated",
                           caption=[
                               "Celtic punk, hardcore punk, bagpipes leading the melody, tin whistle, mandolin, "
                               "banjo, distorted punk guitars, pounding drums, shouted gang vocals in a Boston-Irish "
                               "accent, football-chant chorus",
                               "Celtic punk, Irish folk, pub rock, ragged drunken male vocals in a thick Irish "
                               "accent, accordion, tin whistle, banjo, fiddle, bodhrán, fast jig rhythm, the whole "
                               "pub roaring the chorus"]),
    "ska-en": dict(performer="ska band", cities=["Kingston", "Coventry", "London's Camden", "Boston", "Orange County",
                   "Gainesville", "Long Beach"], cars=EVERYDAY + MUSCLE[:1], syllables=(6, 10), bpm=0,
                   form=[("Verse 1", 8), ("Chorus", 4), ("Verse 2", 8), ("Chorus", 4), ("Bridge", 4), ("Chorus", 4)],
                   caption=[
                       "ska, rocksteady, 1960s Jamaica, soulful male lead in a Jamaican accent with harmony backing "
                       "vocals, offbeat guitar skank, walking bass, trombone and saxophone, shuffle drums",
                       "ska, punk rock, 1979 British two-tone, deadpan male vocals in a working-class English accent, "
                       "choppy offbeat guitar, Farfisa organ, horn section, punchy bass, nervous fast drums",
                       "ska punk, energetic shouted male vocals, trumpet trombone and saxophone section, fast offbeat "
                       "upstrokes, distorted punk guitar breaks, pogo drums"]),
    # Back on the radio: bluegrass, outlaw country and ska passed the user's listen (2026-12-20; outlaw "nothing near
    # what it should be, but okay").
    "bluegrass-en": dict(performer="string band", cities=["Nederland", "Telluride", "Bozeman", "Boulder",
                         "Asheville", "Silverthorne", "Duluth"], cars=TRUCKS + EVERYDAY[3:4], syllables=(6, 10), bpm=0,
                         caption=[
                             "bluegrass, Americana, jam band, warm male lead with high lonesome harmonies, banjo "
                             "rolls, flatpicked guitar, mandolin chop, fiddle, upright bass, no drums",
                             "bluegrass, folk punk, breakneck tempo, shouted harmonies, frantic fiddle and mandolin, "
                             "slapped double bass, guitar strummed hard, no drums",
                             "bluegrass, American folk, virtuosic flatpicked guitar, intricate mandolin, banjo, "
                             "fiddle, upright bass, tight three-part harmony, long instrumental breaks"]),
    "americana-en": dict(performer="alt-country band", cities=["Fort Collins", "Memphis", "Athens, Georgia",
                         "Santa Cruz", "Columbus", "Denton"], cars=TRUCKS + MUSCLE[:1], syllables=(6, 10), bpm=0,
                         caption=[
                             "folk punk, Americana, acoustic trio, tenor guitar, banjo, upright bass, ragtime-tinged "
                             "fingerpicking, wry harmony vocals, foot-stomp rhythm",
                             "alt-country, punk rock, gravelly heartfelt male vocals, jangly and distorted electric "
                             "guitars, pedal steel, driving punk drums, barroom singalong",
                             "Americana, southern rock, three guitars, raspy storytelling male vocals, organ, heavy "
                             "drums, long guitar outro"]),
    # The user's own theory of life (/workspace/zentropy, spine.md) as a faith, on the radio instead of christian-en
    # (2026-12-21): worship songs sung straight about physics. The model's earnest half-understanding is the fun (one
    # tenet per song, filler words banned, was tried and wasn't better). Its profile is hand-written (christian-en's form).
    "zentropy-en": dict(performer="worship leader", cities=["Santa Fe", "Cambridge, Massachusetts", "Brussels",
                        "Princeton", "Berkeley"], cars=EVERYDAY, syllables=(6, 9), bpm=72,
                        caption="contemporary Christian worship, piano, swelling electric guitars, heartfelt vocals, "
                                "congregational singalong chorus",
                        doctrine="""\
- Creation: the Drive (the sun, every gradient) pours exergy downhill. Wherever non-living things leave exergy
  unconsumed, physics tends to bring forth life: dissipative structures with predictive memory. "The universe wants to
  make copies of itself."
- Recursion: the same dynamic repeats; more predictive memory arises wherever less predictive memory saturates. That
  is evolution: cell, creature, mind, each a deeper memory of the future.
- The ledger: what counts is N, the integral of H minus D, exergy taken in minus exergy given up as heat. Stored
  order: in the body, in the children, in what you leave behind. The bank, not the cash.
- Sin: wanton destruction, consuming order and storing nothing. It is non-predictive memory with a cost: every bit
  you hold that doesn't predict the future costs at least k T of heat (Still's bound, Landauer's price), and
  selection prunes the wasteful. Strategic struggle is not sin; gratuitous waste is.
- Salvation: prediction. The General optimum is known only to an Observer outside the universe; no one inside can
  compute it, but through prediction (the process of Still) living things draw near to it. Selection brings the
  creature in step with the Drive, as matter shaken long enough learns to resonate with what shakes it.
- The end: the Drive will run down; the forward light cone is the field of the harvest.
- Prophets: Prigogine (order from fluctuations), Landauer (a bit's price in heat), Still (prediction and
  dissipation), England (dissipative adaptation), Crooks, Friston, Shannon, Boltzmann."""),
}
LANGUAGES = {"en": "English", "es": "Spanish"}
REAL_CARS = {"Benz", "Bentley", "Wraith", "Rolls", "Maybach", "Porsche", "Lambo", "Ferrari", "Rari", "Bugatti", "Chevy",
             "Ford", "Cadillac", "Chevrolet", "Dodge", "Jeep", "Toyota", "Honda", "Mercedes", "Lamborghini"}
TRIES = 6
# A song is kept when, after the rewrites, every section has its line count and at most one line in USABLE off the bar
# (the songs the user approved were kept on looser terms than fits(); one in four threw most of them away).
USABLE = 2


def main():
    profile_path, out = sys.argv[1:3]
    rng = random.Random(int(sys.argv[3]) if len(sys.argv) > 3 else None)
    with open(profile_path) as f:
        p = json.load(f)
    style = STYLES[p["format"]]
    song = brief(p, style, rng)
    if len(sys.argv) > 4:  # a given sound, for formats with several
        song["caption"] = style["caption"][int(sys.argv[4])]
    form = style.get("form") or song_form(p)

    title, sections = parse(ask(draft_prompt(song, form), rng), form)
    for name, n in dict(form).items():
        lines = best = sections.get(name, [])
        for _ in range(TRIES):
            if fits(lines, n, song):
                break
            lines = parse_lines(ask(fit_prompt(song, name, lines, n), rng)) or lines
            if misfit(lines, n, song) < misfit(best, n, song):
                best = lines
        lines = sections[name] = lines if fits(lines, n, song) else best
        lo, hi = song["syllables"]
        bad = sum(not lo <= syllables(ln) <= hi for ln in lines)
        print(f"# {name}: {len(lines)}/{n} lines, {bad} off the bar", file=sys.stderr)
        if len(lines) != n or bad > n // USABLE:
            print(f"# {name} doesn't fit: no song", file=sys.stderr)
            sys.exit(3)
        # Reggaeton's real Spanglish (an English hook) scores about 0.2; a verse gone English, 0.35 and up.
        if p["language"] != "en" and english(lines) > 0.3:
            print(f"# {name} is in English, not {song['language']}: no song", file=sys.stderr)
            sys.exit(3)

    text = f"Title: {title}\n" + "".join(
        f"\n[{name}]\n" + "\n".join(sections[name][:n]) + "\n" for name, n in form)
    with open(out + ".txt", "w") as f:
        f.write(text)
    with open(out + ".json", "w") as f:
        json.dump({"title": title, "format": p["format"], "language": p["language"], "caption": song["caption"],
                   "bpm": style["bpm"], "city": song["city"], "car": song["car"], "themes": song["themes"]}, f,
                  indent=1, ensure_ascii=False)
    print(f"# {p['format']}: {song['city']}, {song['car']}, themes {', '.join(song['themes'])}\n")
    print(text)


def brief(p, style, rng):
    """Who performs and what this song is about, picked from the profile."""
    themes = sorted(p["themes"], key=lambda k: -p["themes"][k] * rng.random())[:3]
    words = [w for w, _ in p["distinctive_words"][:200] if len(w) > 2]
    names = [n for n, _ in p["proper_nouns"][:80] if n not in REAL_CARS and len(n) > 3][:30]
    # A format with several sounds (a list of captions) picks one per song.
    caption = style["caption"] if isinstance(style["caption"], str) else rng.choice(style["caption"])
    adlibs = [a for a, _ in p["adlibs"][:30] if not re.search(r"chorus|verse|bridge|solo|repeat|\dx|x\d|\?|\.\.", a)]
    return {"format": p["format"].rsplit("-", 1)[0].replace("-", " "), "language": LANGUAGES[p["language"]],
            "performer": style["performer"], "city": rng.choice(style["cities"]), "car": rng.choice(style["cars"]),
            "themes": themes, "words": rng.sample(words, min(45, len(words))), "names": names, "adlibs": adlibs,
            "syllables": style["syllables"], "caption": caption, "dialect": style.get("dialect"),
            "doctrine": style.get("doctrine")}


def song_form(p):
    """The profile's most common shape (verses numbered), with its sections' usual lengths."""
    shape = next(s.split("-") for s, _ in p["shapes"] if s and "other" not in s)
    lengths, form, verses = p["lines_per_section"], [], 0
    for kind in shape:
        if kind == "verse":
            verses += 1
            form.append((f"Verse {verses}", max(lengths.get("verse", 8), 4)))
        else:
            form.append((kind.title(), max(lengths.get(kind, 4), 2)))
    return form


def draft_prompt(s, form):
    lo, hi = s["syllables"]
    sections = "\n".join(f"[{name}]  ({n} lines)" for name, n in dict(form).items())
    if s["doctrine"]:
        return f"""Write the complete lyrics of one original contemporary worship song for the in-car radio of an
open-world game that affectionately parodies its genres. The faith it praises is Zentropy, a physics of life. Sing it
with complete sincerity, the way real worship songs are sung: praise, gratitude, longing, surrender, testimony. The
only joke is that it's physics, so the physics must be right: never contradict the doctrine below, never invent new
doctrine. No real artists' names, no lines or hooks from real songs, never God, Jesus or the Lord by name.

The doctrine:
{s['doctrine']}

The worship leader is from {s['city']}. Main themes: {', '.join(s['themes'])}. Make it vivid with concrete images
(sunlight on a leaf, a bacterium dividing, a candle flame, a hurricane, a grandmother's garden, a child learning to
catch, waste heat rising from a city) so a congregation can picture what it sings.

Form, exactly these sections in this order, each with exactly this many lines (a chorus is written once):
{sections}

Every line is one bar: {lo} to {hi} syllables, not counting an ad-lib. Rhymes must actually rhyme; a memorable,
repeatable chorus. Ad-libs sparingly in parentheses at a line's end: {', '.join(s['adlibs'][:20])}.
Words to use naturally: {', '.join(s['words'])}.
Prophets it may name (one or two): {', '.join(s['names'])}.

Plain text only, no markdown, no bold, all in English. First line "Title: ...", then each section's header in square
brackets as above, then its lines, one per line."""
    return f"""Write the complete lyrics of one original {s['language']}-language {s['format']} song for the in-car
radio of an R-rated open-world crime game that affectionately parodies its genres. Write it the way the genre really
talks, as explicit or as clean as the genre is, nothing softened and nothing added. No real artists' names, no lines
or hooks from real songs.

The {s['performer']} is a new artist from {s['city']}. Main themes: {', '.join(s['themes'])}. Their car, if it comes
up: a {s['car']} (a fictional brand; use it instead of any real car brand).

Tell a concrete story: named people, real streets, bars and towns, things that happen, specific details, humor where
the genre has it. No abstract filler: never "spirit", "soul", "aflame", "untamed", "unbound", "destiny", "ignite",
"tales untold". Rhymes must actually rhyme.

Form, exactly these sections in this order, each with exactly this many lines (a chorus is written once):
{sections}

Every line is one bar: {lo} to {hi} syllables, not counting an ad-lib. Rhyme the way the genre does; a memorable,
repeatable chorus. Ad-libs, if the genre uses them, sparingly in parentheses at a line's end: {', '.join(s['adlibs'][:20])}.
Vocabulary the genre leans on (use many naturally): {', '.join(s['words'])}.
Names it drops (use a few): {', '.join(s['names'])}.

{dialect_note(s)}Plain text only, no markdown, no bold, all in {s['language']}. First line "Title: ...", then each
section's header in square brackets as above, then its lines, one per line."""


def dialect_note(s):
    return f"Every line in {s['dialect']}.\n\n" if s["dialect"] else ""


def fit_prompt(s, name, lines, n):
    lo, hi = s["syllables"]
    shown = "\n".join(f"{syllables(ln):2d} | {ln}" for ln in lines) or "(missing)"
    return f"""This is the [{name}] of a {s['language']}-language {s['format']} song (themes {', '.join(s['themes'])};
a {s['performer']} from {s['city']}). Keep its words, language and attitude, explicit words included, but rewrite it to
exactly {n} lines, every line {lo} to {hi} syllables (ad-libs in parentheses don't count), rhyming as before.
{dialect_note(s)}

Syllables | line, as it is now:
{shown}

Answer with only the {n} lines, numbered 1. to {n}., one per line: no header, no syllable counts, no markdown."""


def ask(prompt, rng):
    body = json.dumps({"messages": [{"role": "user", "content": prompt}], "temperature": 0.9, "top_p": 0.95,
                       "max_tokens": 1500, "seed": rng.randrange(1 << 30)}).encode()
    request = urllib.request.Request(SERVER, body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=110) as answer:
        return json.load(answer)["choices"][0]["message"]["content"]


def parse(text, form):
    """The title, and each known section's lines; markdown, unknown sections and blank lines dropped."""
    title, sections, current = "Untitled", {}, None
    known = {name.lower(): name for name, _ in form}
    for raw in text.splitlines():
        line = raw.replace("*", "").replace("_", "").strip()
        if line.lower().startswith(("title:", "título:")):
            title = line.split(":", 1)[1].strip().strip('"')
            continue
        header = re.match(r"^\[([^\]]+)\]", line)
        if header:
            name = header.group(1).split("-")[0].split("(")[0].strip().lower()
            current = known.get(name)
            if current and current in sections:
                current = None  # a repeated section: the first one stands
            elif current:
                sections[current] = []
            continue
        if current and line:
            sections[current].append(line)
    return title, sections


def parse_lines(text):
    """The numbered lines of a rewrite, numbers dropped."""
    lines = (re.match(r"^\d+[.)]\s*(.+)$", raw.replace("*", "").strip()) for raw in text.splitlines())
    return [m.group(1).strip() for m in lines if m]


def fits(lines, n, s):
    """Exactly n lines, at most one in eight off the bar (ACE-Step absorbs that)."""
    lo, hi = s["syllables"]
    return len(lines) == n and sum(not lo <= syllables(ln) <= hi for ln in lines) <= n // 8


def misfit(lines, n, s):
    """How far from fitting: a missing or extra line counts as much as a whole section off the bar."""
    lo, hi = s["syllables"]
    return abs(len(lines) - n) * n + sum(not lo <= syllables(ln) <= hi for ln in lines)


ENGLISH_WORDS = {"the", "my", "and", "is", "it's", "i'm", "you", "your", "with", "of", "this", "that", "in", "on",
                 "just", "but", "she", "he", "we", "they", "been", "life's", "from", "here", "all", "can't", "don't"}


def english(lines):
    """The share of a section's words that are common English ones (a Spanish song that slipped into English)."""
    words = re.findall(r"[a-záéíóúñü']+", " ".join(lines).lower())
    return sum(w in ENGLISH_WORDS for w in words) / max(len(words), 1)


def syllables(line):
    """Rough syllables (English or Spanish): vowel groups per word, an English silent final e dropped; ad-libs in
    parentheses left out."""
    count = 0
    for word in re.findall(r"[a-záéíóúñü']+", re.sub(r"\([^)]*\)", "", line.lower())):
        groups = len(re.findall(r"[aeiouyáéíóúü]+", word))
        if word.endswith("e") and not word.endswith(("le", "ee")) and groups > 1:
            groups -= 1
        count += max(groups, 1)
    return count


if __name__ == "__main__":
    main()
