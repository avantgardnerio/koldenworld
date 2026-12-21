# Performs songs written by lyrics_write.py (<name>.txt with <name>.json beside it) with ACE-Step 1.5 on the GPU,
# loading the models once: each as <name>.mp3 next to its lyrics.
#   python radio_song.py <lyrics.txt>... [--seconds 180]
# Run from an ACE-Step-1.5 checkout with its .venv python (models in ACESTEP_CHECKPOINTS_DIR, or its checkpoints/,
# downloaded on first use). radio_job.py calls perform() in the batch job.
import json
import os
import shutil
import sys

from acestep.handler import AceStepHandler
from acestep.inference import GenerationConfig, GenerationParams, generate_music
from acestep.llm_inference import LLMHandler
from acestep.model_downloader import ensure_lm_model, ensure_main_model, get_checkpoints_dir

LM_MODEL = os.environ.get("LM_MODEL", "acestep-5Hz-lm-0.6B")
LM_BACKEND = os.environ.get("LM_BACKEND", "pt")


def main():
    args = sys.argv[1:]
    seconds = 180.0
    if "--seconds" in args:
        i = args.index("--seconds")
        seconds = float(args[i + 1])
        del args[i:i + 2]
    perform(args, seconds, lambda mp3: print("song:", mp3))


def perform(lyrics_paths, seconds, done):
    """Each song's mp3 beside its lyrics, `done(mp3 path)` called as each is finished."""
    checkpoints = get_checkpoints_dir()
    ensure_main_model(checkpoints)
    ensure_lm_model(LM_MODEL, checkpoints)
    dit = AceStepHandler()
    dit.initialize_service(project_root=os.getcwd(), config_path="acestep-v15-turbo", device="cuda")
    lm = LLMHandler()
    lm.initialize(checkpoint_dir=str(checkpoints), lm_model_path=LM_MODEL, backend=LM_BACKEND, device="cuda")

    for lyrics_path in lyrics_paths:
        stem = lyrics_path.removesuffix(".txt")
        with open(lyrics_path) as f:
            lyrics = f.read().split("\n", 1)[1].strip()  # without the "Title:" line
        with open(stem + ".json") as f:
            meta = json.load(f)
        params = GenerationParams(caption=meta["caption"], lyrics=lyrics, vocal_language=meta["language"],
                                  bpm=meta["bpm"] or None, duration=seconds, seed=1)
        result = generate_music(dit, lm, params, GenerationConfig(batch_size=1, audio_format="mp3"),
                                save_dir=os.path.dirname(stem) or ".")
        if not result.success:
            print(f"failed: {lyrics_path}: {result.error}", file=sys.stderr)
            continue
        shutil.move(result.audios[0]["path"], stem + ".mp3")
        done(stem + ".mp3")


if __name__ == "__main__":
    main()
