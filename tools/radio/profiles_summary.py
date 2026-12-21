# One paragraph per format profile: size, form, top themes, most distinctive words.
#   python3 -I profiles_summary.py <profile.json>...
import json
import sys

for path in sys.argv[1:]:
    p = json.load(open(path))
    shape = next(s for s, _ in p["shapes"] if s and "other" not in s)
    lens = p["lines_per_section"]
    themes = sorted(p["themes"].items(), key=lambda t: -t[1])[:5]
    print(f"== {p['format']}: {p['songs']} songs, {p['views'] / 1e6:.0f}M views, {p['words_per_line']} words/line, "
          f"{shape}, verse {lens.get('verse')} / chorus {lens.get('chorus')}")
    print("   themes:", ", ".join(f"{k} {v:.0%}" for k, v in themes))
    print("   words:", ", ".join(w for w, _ in p["distinctive_words"][:28]))
