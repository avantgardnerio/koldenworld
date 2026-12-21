# A radio format's lyric profile from the Genius dump: what it talks about and how, never its lines.
#   python3 -I lyrics_profile.py <parquet dir> <format> <out.json> [songs]
# A format is Genius tags, a language, years and sometimes a lyric test (FORMATS). Takes its most viewed songs and
# keeps: section structure, line and verse lengths, rhyme density, ad-libs, theme shares, the words most distinctive
# against the rest of the same language and years (slang and swearing included), and the proper nouns it drops.
import collections
import json
import math
import re
import sys

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.dataset as ds

COUNTRY_THEMES = {
    "trucks": r"\b(truck|pickup|tailgate|chevy|ford|four[- ]wheel|4x4|tires|mud|gravel|dirt road|back road|two[- ]lane)\b",
    "drinking": r"\b(beer|whiskey|bourbon|moonshine|shine|cooler|cold one|bar|bottle|drunk|buzz|tequila|honky[- ]tonk)\b",
    "hometown": r"\b(home ?town|small town|county|main street|water tower|farm|field|country|holler|porch|backwoods)\b",
    "family": r"\b(mama|daddy|grandpa|grandma|papa|son|daughter|family|raised)\b",
    "heartbreak": r"\b(broke my heart|heartbreak|goodbye|gone|leavin'?|left me|cheat(in'?|ed)?|lonely|tears?|cry(in'?)?)\b",
    "love": r"\b(love|kiss|girl|baby|darlin'?|honey|sweetheart|forever|wedding|ring)\b",
    "faith": r"\b(god|lord|jesus|pray(er|in'?)?|church|sunday|heaven|amen|bible|preacher|angel)\b",
    "guns_hunting": r"\b(gun|shotgun|rifle|twelve[- ]gauge|\.30-06|huntin'?|hunting|deer|buck|duck|camo|trigger|pistol)\b",
    "outdoors": r"\b(river|creek|lake|fishin'?|fishing|bait|sunset|moon|stars|pines?|bonfire|fire|holler)\b",
    "party": r"\b(friday night|saturday night|party|dance|bonfire|crank it up|radio|hell raisin'?)\b",
    "patriotism": r"\b(america|american|flag|freedom|red,? white|soldier|troops|land of the free)\b",
    "work": r"\b(work(in'?)?|job|boss|paycheck|overtime|factory|plow|tractor|sweat|blue collar|hard day)\b",
}
RAP_THEMES = {
    "money": r"\b(money|cash|racks?|bands|bread|guap|rich|millions?|bank|paper|dough|commas|bag|hundreds)\b",
    "sex": r"\b(sex|fuck(ed|in'?|ing)? (her|you|me)|pussy|dick|ass|bed|naked|ride it|thot|freak|head)\b",
    "violence": r"\b(gun|glock|pistol|shoot|shot|kill|murder|blood|strap|chopper|draco|smoke|opps?|beef|body|bodies|trigger|bullets?)\b",
    "drugs": r"\b(weed|kush|lean|codeine|pills?|percs?|molly|xans?|coke|dope|trap|high|blunt|smoke|drank|syrup)\b",
    "cars": r"\b(car|whip|benz|lambo|bentley|rari|ferrari|porsche|wraith|rolls|coupe|drop ?top|foreign|ride|maybach)\b",
    "fashion": r"\b(gucci|prada|louis|vuitton|chanel|versace|balenciaga|dior|fendi|designer|drip|ice|chain|rolex|patek|ap)\b",
    "loyalty_haters": r"\b(haters?|fake|snakes?|real|loyal|trust|squad|gang|brothers?|day ?ones?|crew|team)\b",
    "struggle": r"\b(hood|streets?|broke|struggle|poverty|jail|prison|cell|mama|projects|grind|hustle)\b",
    "love": r"\b(love|heart|miss you|baby|girl|forever|together|lonely)\b",
    "faith_death": r"\b(god|lord|pray|heaven|hell|devil|jesus|die|death|dead|rip|grave|funeral)\b",
    "party": r"\b(club|party|turn up|bottles?|drunk|lit|dance|shots)\b",
}
ENGLISH_THEMES = {
    "love": r"\b(love|lovin'?|kiss|baby|darling|honey|forever|together|hold you|need you)\b",
    "heartbreak": r"\b(broke(n)? my heart|heartbreak|goodbye|gone|left me|leavin'?|lonely|tears?|cry(in'?|ing)?|miss you)\b",
    "sex": r"\b(sex|sexy|bed|body|naked|touch me|ride|freak|fuck(ed|in'?|ing)? (her|you|me)|lick|grind)\b",
    "party": r"\b(party|club|dance|dancin'?|tonight|weekend|friday|saturday|turn(t)? up|drinks?|shots)\b",
    "money": r"\b(money|cash|rich|dollars?|diamonds?|gold|paid|millions?|bank)\b",
    "drinking": r"\b(drunk|whiskey|beer|wine|bottle|bar|vodka|tequila|liquor)\b",
    "drugs": r"\b(high|weed|smoke|pills?|cocaine|coke|dope|stoned|needle)\b",
    "faith": r"\b(god|lord|jesus|pray(er|in'?|ing)?|heaven|grace|savior|hallelujah|amen|holy|spirit|cross)\b",
    "rebellion_freedom": r"\b(free(dom)?|run(nin'?|ning)? away|wild|rebel|break the rules|young|forever young|alive)\b",
    "violence": r"\b(gun|kill|blood|fight|shoot|war|die|dead|knife)\b",
    "darkness": r"\b(dark(ness)?|pain|demons?|hell|devil|scream|empty|alone|lost|nightmare)\b",
    "nostalgia": r"\b(remember|memories|used to|back then|yesterday|old days|summer|years ago)\b",
}
OUTLAW_THEMES = {
    **COUNTRY_THEMES,
    "prison_law": r"\b(prison|jail|cell|sheriff|judge|warden|chain gang|parole|outlaw|wanted|law(man)?|folsom)\b",
    "rambling": r"\b(highway|road|ramblin'?|rambling|train|freight|drifter|wanderin'?|movin' on|honky[- ]tonks?|bus)\b",
    "drugs": r"\b(cocaine|pills|weed|reefer|smoke|high|stoned|needle|whites|speed)\b",
}
OI_THEMES = {
    "working_class": r"\b(work(in'?|ing)?|factory|wages|dole|working class|job|boss|shift|labour|labor|docks?|union)\b",
    "pub_drinking": r"\b(pub|pints?|beer|lager|ale|drunk|drinkin'?|drinking|bar|booze|whiskey|round)\b",
    "unity": r"\b(oi|unity|united|together|mates?|brothers?|skins?|skinheads?|punks?|boot boys|crew|our lot)\b",
    "fighting": r"\b(fight(in'?|ing)?|boots?|aggro|riot|battle|bovver|kick|smash|blood|war)\b",
    "police_state": r"\b(police|coppers?|cops?|old bill|law|system|government|politicians?|establishment|state|prison)\b",
    "football": r"\b(football|terraces?|match|cup|saturday|team|stadium|supporters?|away end)\b",
    "streets_pride": r"\b(streets?|city|london|east end|town|estate|youth|pride|proud|working man)\b",
    "rebellion": r"\b(rebel|revolution|against|never surrender|resist|fight back|no future|anarchy)\b",
}
CELTIC_THEMES = {
    "drinking": r"\b(whiskey|whisky|drink(in'?|ing)?|drunk|pints?|ale|beer|gin|rum|bottle|pub|bar|jar|porter|stout)\b",
    "ireland_home": r"\b(ireland|irish|erin|dublin|galway|belfast|cork|kerry|county|emerald|shamrock|old country|home)\b",
    "emigration": r"\b(emigrant|exile|far away|across the (sea|ocean)|boston|new york|america|leave|left behind|ship)\b",
    "sea": r"\b(sea|ocean|sail(or|ors|in'?|ing)?|ship|whal(e|er|ing)|captain|port|harbou?r|waves|shore|tide)\b",
    "rebels": r"\b(rebel|republic|ira|british|english|crown|soldier|rising|freedom|fight|war|gun|army)\b",
    "death_wake": r"\b(die|died|dead|death|grave|wake|funeral|coffin|ghost|buried|rest in peace|heaven|hell)\b",
    "love": r"\b(love|darlin'?|girl|lass|sweetheart|kiss|bride|maid|marry|heart)\b",
    "work_poverty": r"\b(work|navvy|dock|mine|miner|poor|hungry|famine|landlord|rent|wages|union)\b",
    "fighting_brawls": r"\b(fight|brawl|punch|boots|blood|knife|fists|scrap|riot)\b",
    "faith": r"\b(god|lord|jesus|mary|saint|pray|church|priest|sin|holy)\b",
}
SKA_THEMES = {
    "dancing_skanking": r"\b(dance|dancin'?|dancing|skank(in'?|ing)?|move your feet|ska|rude ?boys?|rude ?girls?|stomp)\b",
    "rudeboys_style": r"\b(rude ?boys?|rudies|suits?|pork ?pie|loafers|shoes|sharp|style|cool)\b",
    "unity_antiracism": r"\b(unity|together|black and white|racist|racism|nazi|fascist|equal|brothers?|sisters?)\b",
    "work_dole": r"\b(work(in'?|ing)?|job|dole|unemploy(ed|ment)|wages|money|broke|rent|poor|boss)\b",
    "drinking_partying": r"\b(drink(in'?|ing)?|drunk|beer|party|pub|bar|night out|weekend|hangover)\b",
    "love": r"\b(love|girl|baby|darlin'?|kiss|heart|sweet|honey)\b",
    "heartbreak": r"\b(gone|goodbye|left me|lonely|cry(in'?|ing)?|tears?|broke(n)? my heart|leave)\b",
    "politics_system": r"\b(government|police|system|politicians?|war|army|riot|nation|vote|thatcher|president)\b",
    "violence_streets": r"\b(fight|gun|knife|shot|blood|streets?|gang|violence|kill)\b",
    "faith": r"\b(god|lord|jah|jesus|pray|heaven|babylon|zion)\b",
    "youth_scene": r"\b(kids?|young|youth|punk|scene|band|show|friends?|summer|skate)\b",
}
BLUEGRASS_THEMES = {
    **{k: COUNTRY_THEMES[k] for k in ("drinking", "family", "heartbreak", "love", "faith", "work")},
    "mountains_nature": r"\b(mountains?|hills?|holler|valley|river|creek|pines?|snow|rocky|colorado|montana|"
                        r"appalachia|kentucky|blue ridge|cabin|woods)\b",
    "rambling": r"\b(highway|road|ramblin'?|rambling|train|railroad|freight|drifter|wanderin'?|movin' on|bus|miles)\b",
    "death_loss": r"\b(die|died|dead|death|grave|buried|funeral|ghost|gone|lost)\b",
    "moonshine_drugs": r"\b(moonshine|shine|still|corn liquor|whiskey|cocaine|pills|weed|high|smoke)\b",
}
SPANISH_THEMES = {
    "amor": r"\b(amor|te quiero|te amo|corazón|besos?|enamorad[oa]|mi vida|cariño)\b",
    "desamor": r"\b(te fuiste|olvidar(te)?|llorar|lágrimas?|dolor|sufrir|engaño|traición|ya no)\b",
    "sexo": r"\b(perreo|perrear|culo|bellaca|bellaqueo|chingar|cama|desnud[oa]|sexo|nalgas|mamar|chimbo|toto|bicho)\b",
    "fiesta": r"\b(fiesta|discoteca|disco|party|baila(r)?|bailando|rumba|jangueo|pista|botella|copas?)\b",
    "dinero": r"\b(dinero|billetes?|feria|lana|cuartos|millones|rico|dólares|oro|prendas?)\b",
    "violencia": r"\b(pistola|cuerno|plomo|balas?|matar|muert[oa]|guerra|fierro|ak|rifle|sicari[oa]|enemigos?)\b",
    "drogas": r"\b(mota|perico|polvo|coca|droga|humo|fumar|cristal|blunt|marihuana)\b",
    "narco_vida": r"\b(patrón|jefe|plaza|cártel|clika|plebes?|compas?|escoltas?|sierra|rancho|sinaloa|culiacán|troca|blindad[ao])\b",
    "fe": r"\b(dios|virgen|señor|rezar|cielo|bendición|bendecido|santo)\b",
    "familia": r"\b(madre|mamá|jefa|padre|papá|hermanos?|familia|hij[oa]s?)\b",
    "barrio_calle": r"\b(barrio|calle|caserío|bloque|cárcel|policía|la jura|gatos?)\b",
}
# Radio formats: Genius tags, language, years, and an optional lyric test (a pattern a song must match at least n
# times: Christian music has no tag of its own, but says Jesus, Lord, God and pray over and over).
FORMATS = {
    "rap-en": {"tags": ["rap"], "language": "en", "years": (2010, 2030), "themes": RAP_THEMES},
    "country-en": {"tags": ["country"], "language": "en", "years": (2010, 2030), "themes": COUNTRY_THEMES},
    "rnb-en": {"tags": ["rb"], "language": "en", "years": (2005, 2030), "themes": ENGLISH_THEMES},
    "pop-en": {"tags": ["pop"], "language": "en", "years": (2010, 2030), "themes": ENGLISH_THEMES},
    "classic-rock-en": {"tags": ["rock"], "language": "en", "years": (1965, 1995), "themes": ENGLISH_THEMES},
    "alt-rock-en": {"tags": ["rock"], "language": "en", "years": (2000, 2030), "themes": ENGLISH_THEMES,
                    "extra_artists": ["The Rural Alberta Advantage"]},
    "classic-soul-en": {"tags": ["rb", "pop"], "language": "en", "years": (1960, 1989), "themes": ENGLISH_THEMES,
                        "background_tags": ["rock", "country"]},
    "christian-en": {"tags": ["pop", "rock", "rb"], "language": "en", "years": (1995, 2030), "themes": ENGLISH_THEMES,
                     "lyric_test": (r"\b(jesus|lord|god|savior|pray|hallelujah|holy|grace)\b", 6)},
    "latin-urban-es": {"tags": ["rap", "pop", "rb"], "language": "es", "years": (2010, 2030), "themes": SPANISH_THEMES},
    "regional-mexican-es": {"tags": ["country"], "language": "es", "years": (2000, 2030), "themes": SPANISH_THEMES},
    # Scenes, not tags: by artist, against the mainstream around them.
    "outlaw-country-en": {"artists": [
        "Johnny Cash", "Willie Nelson", "Waylon Jennings", "Merle Haggard", "Kris Kristofferson", "David Allan Coe",
        "Billy Joe Shaver", "Jerry Jeff Walker", "Hank Williams Jr.", "Townes Van Zandt", "Guy Clark", "Steve Earle",
        "The Highwaymen", "Johnny Paycheck", "Tompall Glaser", "Hank Williams III", "Shooter Jennings", "Jamey Johnson",
        "Whitey Morgan and the 78's", "Sturgill Simpson", "Chris Stapleton", "Tyler Childers", "Colter Wall",
        "Cody Jinks", "Zach Bryan", "Jason Isbell", "Turnpike Troubadours", "Koe Wetzel", "Ryan Bingham",
        "Charley Crockett", "Blackberry Smoke", "Ward Davis",
        "Wayne Hancock", "Dale Watson", "Scott H. Biram", "Bob Wayne", "Unknown Hinson", "Butch Hancock", "James Hand"],
        "language": "en", "years": (1950, 2030), "themes": OUTLAW_THEMES, "background_tags": ["country"]},
    # Oi! and the street punk around it (Rancid, Stiff Little Fingers); not the far-right "RAC" bands.
    "oi-punk-en": {"artists": [
        "Cock Sparrer", "Sham 69", "Cockney Rejects", "Angelic Upstarts", "The Business", "The 4-Skins", "Blitz",
        "The Oppressed", "Last Resort", "Infa-Riot", "The Templars", "Booze & Glory", "Street Dogs", "Hard Skin",
        "Oxymoron", "Discipline", "Evil Conduct", "Bishops Green", "Perkele", "Major Accident", "Argy Bargy",
        "Peter and the Test Tube Babies", "Anti-Nowhere League", "The Partisans", "Bombshell Rocks",
        "Dropkick Murphys", "Rancid", "Stiff Little Fingers"],
        "language": "en", "years": (1975, 2030), "themes": OI_THEMES, "background_tags": ["rock"]},
    # Celtic punk, with the trad it grew from (The Dubliners, Fiddler's Green); Dropkick Murphys in both stations.
    "celtic-punk-en": {"artists": [
        "The Pogues", "The Tossers", "Dropkick Murphys", "Flogging Molly", "The Real McKenzies", "The Rumjacks",
        "The Dreadnoughts", "Black 47", "Flatfoot 56", "The Mahones", "Blood or Whiskey", "The Go Set", "Street Dogs",
        "Shane MacGowan", "Mutiny", "Ferocious Dog", "The Dubliners", "Fiddler's Green"],
        "language": "en", "years": (1960, 2030), "themes": CELTIC_THEMES, "background_tags": ["rock"]},
    # Ska's three waves: Jamaica (and rocksteady), 2 Tone, third wave and ska punk. Sublime in, No Doubt (pop) out.
    "ska-en": {"artists": [
        "Toots & The Maytals", "Desmond Dekker", "Prince Buster", "Laurel Aitken", "The Skatalites", "Judge Dread",
        "Madness", "The Specials", "The Beat", "Bad Manners", "The Selecter", "Fun Boy Three",
        "Operation Ivy", "The Mighty Mighty Bosstones", "Less Than Jake", "Reel Big Fish", "Streetlight Manifesto",
        "Goldfinger", "Catch 22", "The Suicide Machines", "Voodoo Glow Skulls", "Five Iron Frenzy", "Mustard Plug",
        "The Toasters", "The Slackers", "Hepcat", "Fishbone", "Choking Victim", "Dance Hall Crashers", "Save Ferris",
        "The Interrupters", "Sonic Boom Six", "Kemuri", "The Planet Smashers", "Buck-O-Nine", "We Are The Union",
        "Murphy's Law", "Sublime"],
        "language": "en", "years": (1960, 2030), "themes": SKA_THEMES, "background_tags": ["rock", "pop"]},
    # Bluegrass and jamgrass, the mountain-town sound (Trout Steak Revival has one song on Genius; Moonshine Wagon none).
    "bluegrass-en": {"artists": [
        "Kitchen Dwellers", "Trout Steak Revival", "Billy Strings", "Greensky Bluegrass", "Yonder Mountain String Band",
        "Leftover Salmon", "The Infamous Stringdusters", "Railroad Earth", "Elephant Revival", "Trampled by Turtles",
        "Punch Brothers", "Old Crow Medicine Show", "Hackensaw Boys", "Pert Near Sandstone", "Split Lip Rayfield"],
        "language": "en", "years": (1990, 2030), "themes": BLUEGRASS_THEMES, "background_tags": ["country", "pop"]},
    # Punk-rooted alt-country and Americana (Drag the River isn't on Genius).
    "americana-en": {"artists": [
        "The Devil Makes Three", "Drag the River", "Lucero", "Two Cow Garage", "Chuck Ragan", "Austin Lucas",
        "Larry and His Flask", "Cory Branan", "Joe Pug", "Drive-By Truckers", "Old 97's", "Uncle Tupelo", "Son Volt",
        "Whiskeytown", "Hayes Carll", "Slackeye Slim"],
        "language": "en", "years": (1988, 2030), "themes": OUTLAW_THEMES, "background_tags": ["country", "pop"]},
}
NOT_VOCABULARY = set("""
chorus verse pre post bridge intro outro solo instrumental interlude hook refrain spoken repeat x2 x3 x4 guitar
estribillo coro interludio puente precoro verso
the and of to a in is it on at by as or for with from that this these those there there's are were was be been am
will i'll i've you're we're they're you you've your our my me i it's an but so if then than
el la los las de del y o que en un una es por con para lo le se su mi tu muy pero
""".split())
SECTION = re.compile(r"^\[([^\]:]+)")
ADLIB = re.compile(r"\(([^()]{1,24})\)")
WORD = re.compile(r"[a-záéíóúñü']+")
PROPER = re.compile(r"(?<=[a-záéíóúñ,] )([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})")


def main():
    path, name, out = sys.argv[1:4]
    count = int(sys.argv[4]) if len(sys.argv) > 4 else 20000
    f = FORMATS[name]
    data = ds.dataset(path, format="parquet")
    lo, hi = f["years"]
    base = (pc.field("language") == f["language"]) & (pc.field("year") >= lo) & (pc.field("year") <= hi)
    base &= ~pc.starts_with(pc.field("artist"), pattern="Genius")  # Genius's own translations of others' songs
    tags = pc.field("artist").isin(f["artists"]) if "artists" in f else pc.field("tag").isin(f["tags"])
    if "extra_artists" in f:  # artists Genius files under other tags
        tags |= pc.field("artist").isin(f["extra_artists"])
    genre = most_viewed(data, base & tags, count, f.get("lyric_test"))
    # What it's measured against: the same language and years, other tags (or the given ones, less a scene's own
    # artists); Christian against the same tags' other songs.
    others = pc.field("tag").isin(f["background_tags"]) & ~tags if "background_tags" in f else ~tags
    background = most_viewed(data, base & (tags if "lyric_test" in f else others), count)

    songs = genre.column("lyrics").to_pylist()
    profile = {"format": name, "tags": f.get("tags"), "artists": f.get("artists"), "language": f["language"],
               "years": [lo, hi],
               "songs": len(songs), "views": int(pc.sum(genre.column("views")).as_py())}
    profile.update(structure(songs))
    profile["themes"] = {k: round(sum(1 for s in songs if re.search(v, s.lower())) / len(songs), 3)
                         for k, v in f["themes"].items()}
    # Not vocabulary: section labels written as text, function words, and the format's own artists' names.
    artists = {w for a in set(genre.column("artist").to_pylist()) for w in WORD.findall((a or "").lower())}
    profile["distinctive_words"] = [(w, z) for w, z in distinctive(songs, background.column("lyrics").to_pylist(), 600)
                                    if w not in NOT_VOCABULARY and w not in artists][:300]
    profile["adlibs"] = top(a.lower().strip() for s in songs for a in ADLIB.findall(s))
    profile["proper_nouns"] = top((p for s in songs for p in set(PROPER.findall(s))), 150)
    with open(out, "w") as f:
        json.dump(profile, f, indent=1, ensure_ascii=False)
    print(json.dumps({k: v for k, v in profile.items() if k not in ("distinctive_words", "proper_nouns", "adlibs")},
                     indent=1))
    print("distinctive:", ", ".join(w for w, _ in profile["distinctive_words"][:80]))
    print("adlibs:", ", ".join(a for a, _ in profile["adlibs"][:40]))
    print("proper nouns:", ", ".join(p for p, _ in profile["proper_nouns"][:60]))


def most_viewed(data, where, count, lyric_test=None):
    """The `count` most viewed songs matching `where` (and the lyric test), with their lyrics. Ranked on ids and views
    alone: a whole genre's lyrics are more than one Arrow string array holds."""
    if lyric_test:
        pattern, times = lyric_test
        candidates = []
        for batch in data.to_batches(columns=["id", "lyrics"], filter=where):
            hits = pc.count_substring_regex(pc.utf8_lower(batch.column("lyrics")), pattern)
            candidates.append(pc.filter(batch.column("id"), pc.greater_equal(hits, times)))
        where = where & pc.field("id").isin(pa.concat_arrays(candidates) if candidates else [])
    ranked = data.to_table(columns=["id", "views"], filter=where).sort_by([("views", "descending")])
    top = ranked.column("id").slice(0, count)
    return data.to_table(columns=["id", "views", "artist", "lyrics"], filter=pc.field("id").isin(top))


def structure(songs):
    """Sections in order, lines per section, words per line, and how often consecutive lines end alike."""
    sections, lines_per, words_per, rhymes, pairs = collections.Counter(), collections.defaultdict(list), [], 0, 0
    shapes = collections.Counter()
    for s in songs:
        order, current, n, last = [], None, 0, None
        for line in s.splitlines():
            line = line.strip()
            m = SECTION.match(line)
            if m:
                if current:
                    lines_per[current].append(n)
                current, n, last = kind(m.group(1)), 0, None
                order.append(current)
                continue
            words = WORD.findall(ADLIB.sub("", line).lower())
            if not words:
                continue
            n += 1
            words_per.append(len(words))
            end = words[-1].strip("'")
            if last is not None:
                pairs += 1
                rhymes += end != last and end[-2:] == last[-2:]
            last = end
        if current:
            lines_per[current].append(n)
        sections.update(order)
        shapes["-".join(collapse(order))] += 1
    median = lambda xs: sorted(xs)[len(xs) // 2] if xs else 0
    return {
        "sections": dict(sections.most_common(10)),
        "shapes": shapes.most_common(10),
        "lines_per_section": {k: median(v) for k, v in lines_per.items() if len(v) > 50},
        "words_per_line": median(words_per),
        "adjacent_rhyme_rate": round(rhymes / max(pairs, 1), 3),
    }


def kind(header):
    h = header.lower()
    for k in ("intro", "verse", "pre-chorus", "chorus", "hook", "bridge", "outro", "refrain", "interlude"):
        if k in h:
            return "chorus" if k in ("hook", "refrain") else k
    return "other"


def collapse(order):
    return [k for i, k in enumerate(order) if i == 0 or order[i - 1] != k]


def distinctive(songs, background, n=300):
    """Words by log-odds against the background (informative Dirichlet prior), seen in at least 1% of songs."""
    def counts(texts):
        c, docs = collections.Counter(), collections.Counter()
        for t in texts:
            ws = WORD.findall(ADLIB.sub("", t).lower())
            c.update(ws)
            docs.update(set(ws))
        return c, docs
    a, docs = counts(songs)
    b, _ = counts(background)
    prior = a + b
    na, nb, n0 = sum(a.values()), sum(b.values()), sum(prior.values())
    scores = []
    for w, df in docs.items():
        if df < len(songs) / 100 or len(w) < 2:
            continue
        p = prior[w] / n0 * 1000
        la = math.log((a[w] + p) / (na + 1000 - a[w] - p))
        lb = math.log((b[w] + p) / (nb + 1000 - b[w] - p))
        z = (la - lb) / math.sqrt(1 / (a[w] + p) + 1 / (b[w] + p))
        scores.append((w, round(z, 1)))
    return sorted(scores, key=lambda s: -s[1])[:n]


def top(items, n=100):
    return collections.Counter(items).most_common(n)


if __name__ == "__main__":
    main()
