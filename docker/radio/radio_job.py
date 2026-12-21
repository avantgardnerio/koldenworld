# One station's songs, as one child of an AWS Batch array job (deploy/radio-batch.yml): the station is STATIONS
# (comma-separated profile names) at AWS_BATCH_JOB_ARRAY_INDEX. SONGS songs are written by llama-server (Mistral Nemo,
# fetched from Hugging Face) with tools/radio/lyrics_write.py, then performed by ACE-Step (tools/radio/radio_song.py),
# each one uploaded to OUT/<station>/ (s3://) as soon as it's done: lyrics first, then its mp3. A song the model can't
# fit is skipped for the next seed (at most SONGS * 3 tries). Exits when done, and Batch scales the instance away.
import os
import subprocess
import sys
import time
import urllib.request

import boto3
from huggingface_hub import hf_hub_download

TOOLS = "/opt/radio"
WORK = "/scratch/radio"
MODEL_REPO = "bartowski/Mistral-Nemo-Instruct-2407-GGUF"
MODEL_FILE = "Mistral-Nemo-Instruct-2407-Q5_K_M.gguf"
LLAMA = "http://127.0.0.1:8090"
BUCKET_REGION = "us-east-2"
TYPES = {".txt": "text/plain; charset=utf-8", ".json": "application/json", ".mp3": "audio/mpeg"}


def main():
    index = int(os.environ.get("AWS_BATCH_JOB_ARRAY_INDEX", "0"))
    station = os.environ["STATIONS"].split(",")[index]
    songs = int(os.environ["SONGS"])
    seed = int(os.environ.get("SEED", "1000")) + 1000 * index
    bucket, prefix = os.environ["OUT"].removeprefix("s3://").split("/", 1)
    s3 = boto3.client("s3", region_name=BUCKET_REGION)
    here = f"{WORK}/{station}"
    os.makedirs(here, exist_ok=True)

    def upload(path):
        key = f"{prefix}/{station}/{os.path.basename(path)}"
        s3.upload_file(path, bucket, key, ExtraArgs={"ContentType": TYPES[os.path.splitext(path)[1]]})
        log(f"uploaded s3://{bucket}/{key}")

    log(f"{station}: {songs} songs from seed {seed}")
    model = hf_hub_download(MODEL_REPO, MODEL_FILE, local_dir=f"{WORK}/models")
    llama = subprocess.Popen(["llama-server", "-m", model, "-ngl", "99", "-c", "8192",
                              "--host", "127.0.0.1", "--port", "8090"],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    wait_for(f"{LLAMA}/health")

    written = []
    for tried in range(songs * 3):
        if len(written) == songs:
            break
        out = f"{here}/{station}-{len(written) + 1:03d}"
        result = subprocess.run([sys.executable, "-I", f"{TOOLS}/lyrics_write.py", f"{TOOLS}/profiles/{station}.json",
                                 out, str(seed + tried)], capture_output=True, text=True)
        if result.returncode != 0:
            log(f"seed {seed + tried}: no song ({result.returncode}) {' | '.join(result.stderr.split(chr(10))[-4:])}")
            continue
        log(f"seed {seed + tried}: {result.stdout.splitlines()[0]}")
        upload(out + ".txt")
        upload(out + ".json")
        written.append(out + ".txt")
    llama.terminate()
    llama.wait()
    log(f"{len(written)} of {songs} songs written; performing")

    os.chdir("/opt/ace-step")
    sys.path.insert(0, TOOLS)
    import radio_song
    radio_song.perform(written, float(os.environ.get("SECONDS", "180")), upload)
    log("done")


def wait_for(url, seconds=300):
    for _ in range(seconds):
        try:
            with urllib.request.urlopen(url, timeout=5):
                return
        except OSError:
            time.sleep(1)
    sys.exit(f"{url} never answered")


def log(message):
    print(time.strftime("%H:%M:%S"), message, flush=True)


if __name__ == "__main__":
    main()
