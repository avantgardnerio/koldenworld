# The car radio's song generator as a batch job (deploy/radio-batch.yml, docker/radio/radio_job.py): llama.cpp's CUDA
# server image (llama-server) with ACE-Step 1.5 at a pinned commit in its own Python 3.12 (uv), and tools/radio.
# The models aren't in the image; each job fetches them from Hugging Face onto the instance store. Built by
# deploy/radio-run.sh:
#   docker build --build-context tools=tools/radio docker/radio
FROM ghcr.io/ggml-org/llama.cpp:server-cuda@sha256:b0d6325a67adb906839e0e3ef9c4127fb4693f1708508cf9775907478a25498e
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git ffmpeg \
    && rm -rf /var/lib/apt/lists/*

ARG ACE_STEP_COMMIT=2e59c9d00d62
ENV UV_PYTHON_INSTALL_DIR=/opt/python UV_LINK_MODE=copy
RUN git clone https://github.com/ACE-Music/ACE-Step-1.5.git /opt/ace-step \
    && cd /opt/ace-step && git checkout "$ACE_STEP_COMMIT" \
    && uv sync --frozen \
    && uv pip install --python .venv/bin/python boto3 \
    && rm -rf /root/.cache

COPY --from=tools lyrics_write.py radio_song.py /opt/radio/
COPY --from=tools profiles /opt/radio/profiles
COPY radio_job.py /opt/radio/
ARG VERSION=unversioned
ENV RADIO_VERSION=$VERSION ACESTEP_CHECKPOINTS_DIR=/scratch/radio/checkpoints HF_HOME=/scratch/radio/hf \
    PYTHONUNBUFFERED=1 LD_LIBRARY_PATH=/app:$LD_LIBRARY_PATH PATH=/app:$PATH
ENTRYPOINT ["/opt/ace-step/.venv/bin/python", "/opt/radio/radio_job.py"]
