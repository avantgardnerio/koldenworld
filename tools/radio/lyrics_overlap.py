# Checks generated lyrics against every song of a genre and language in the Genius dump: any run of N words in a row
# that a real song has too (ad-libs and headers left out). Common phrases ("i don't give a fuck") will match some;
# a long run, or many, means it copied.
#   python3 -I lyrics_overlap.py <parquet dir> <tag> <language> <lyrics.txt> [n]
import collections
import re
import sys

import pyarrow.compute as pc
import pyarrow.dataset as ds

WORD = re.compile(r"[a-z']+")
NOISE = re.compile(r"\[[^\]]*\]|\([^)]*\)")


def words(text):
    return WORD.findall(NOISE.sub(" ", text.lower()).replace("’", "'"))


def grams(ws, n):
    return {" ".join(ws[i:i + n]) for i in range(len(ws) - n + 1)}


def main():
    path, tag, language, lyrics_path = sys.argv[1:5]
    n = int(sys.argv[5]) if len(sys.argv) > 5 else 6
    with open(lyrics_path) as f:
        mine = grams(words(f.read().split("\n", 1)[-1]), n)
    hits = collections.defaultdict(list)
    data = ds.dataset(path, format="parquet")
    scanned = 0
    for batch in data.to_batches(columns=["title", "artist", "lyrics"],
                                 filter=(pc.field("tag") == tag) & (pc.field("language") == language)):
        for title, artist, text in zip(*(batch.column(c).to_pylist() for c in ("title", "artist", "lyrics"))):
            scanned += 1
            for g in mine & grams(words(text), n):
                hits[g].append(f"{artist} - {title}")
    print(f"{len(mine)} {n}-word runs checked against {scanned} songs: {len(hits)} found elsewhere")
    for g, songs in sorted(hits.items(), key=lambda h: -len(h[1])):
        print(f"  {len(songs):6d} songs  \"{g}\"  e.g. {songs[0]}")


if __name__ == "__main__":
    main()
