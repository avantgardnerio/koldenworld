# The radio's library from the songs the runs made (radio_job.py's <station>-NNN.{json,mp3}, under any folders given):
# each station on the air's songs as <out>/<station>/NNN.mp3, and <out>/catalog.json listing the stations, each with
# its songs (file, title, the singer's city, seconds) in the order they're numbered. The viewer plays it (radio.ts).
#   python3 -I library.py <out> <songs dir>...
import json
import os
import shutil
import subprocess
import sys

# On the air, in dial order: the station, and the name the car's display shows. Zentropy plays instead of Christian.
STATIONS = [
    ("rap-en", "Rap"), ("rnb-en", "R&B"), ("pop-en", "Pop"), ("country-en", "Country"),
    ("outlaw-country-en", "Outlaw Country"), ("bluegrass-en", "Bluegrass"), ("classic-rock-en", "Classic Rock"),
    ("alt-rock-en", "Alt Rock"), ("classic-soul-en", "Classic Soul"), ("ska-en", "Ska"),
    ("latin-urban-es", "Latin Urban"), ("regional-mexican-es", "Regional Mexican"), ("zentropy-en", "Zentropy"),
]


def main():
    out, sources = sys.argv[1], sys.argv[2:]
    songs = {station: [] for station, _ in STATIONS}
    for source in sources:
        for root, _, files in sorted(os.walk(source)):
            for name in sorted(files):
                stem = os.path.join(root, name.removesuffix(".json"))
                if name.endswith(".json") and os.path.exists(stem + ".mp3"):
                    with open(stem + ".json") as f:
                        meta = json.load(f)
                    if meta["format"] in songs:
                        songs[meta["format"]].append((stem, meta))

    catalog = []
    for station, name in STATIONS:
        os.makedirs(f"{out}/{station}", exist_ok=True)
        listed = []
        for n, (stem, meta) in enumerate(songs[station], 1):
            file = f"{station}/{n:03d}.mp3"
            shutil.copyfile(stem + ".mp3", f"{out}/{file}")
            listed.append({"file": file, "title": meta["title"], "city": meta["city"], "seconds": seconds(stem + ".mp3")})
        catalog.append({"id": station, "name": name, "songs": listed})
        print(f"{station}: {len(listed)} songs")
    with open(f"{out}/catalog.json", "w") as f:
        json.dump({"stations": catalog}, f, indent=1, ensure_ascii=False)


def seconds(mp3):
    """Its length, to a tenth of a second (ffprobe)."""
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp3],
                           capture_output=True, text=True, check=True)
    return round(float(probe.stdout), 1)


if __name__ == "__main__":
    main()
