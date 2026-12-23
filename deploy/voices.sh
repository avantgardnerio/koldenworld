#!/usr/bin/env bash
# Puts the voices on S3, once (and again when the model or ONNX Runtime changes): Kokoro-82M (Apache-2.0, the ONNX
# export at a pinned revision: its config, tokenizer, 8-bit model (wasm) and full one (WebGPU)), the voices speech.ts picks from, and ONNX
# Runtime Web's wasm (the version @huggingface/transformers bundles, from node_modules), into
# s3://koldenworld-data-2/world/kokoro/<MODEL>/. The browser loads them from /world/kokoro/ (CloudFront straight from
# the bucket; cellgen locally) and runs the model itself (voice.ts). Files are kept in data/kokoro/ between runs.
#
#   deploy/voices.sh
#
# Credentials: as deploy.sh's (AWS_PROFILE=koldenworld by default).
set -euo pipefail
cd "$(dirname "$0")/.."

export AWS_PROFILE="${AWS_PROFILE-koldenworld}"
[ -n "$AWS_PROFILE" ] || unset AWS_PROFILE
export AWS_REGION=us-east-2 AWS_DEFAULT_REGION=us-east-2

MODEL=kokoro-82m-v1.0
REPO=https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231
# The English voices graded C− or better (kokoro-js' voices.js); keep in step with VOICES in voice.ts.
VOICES="af_heart af_bella af_nicole bf_emma af_aoede af_kore af_sarah af_nova af_alloy bf_isabella af_sky
  am_fenrir am_michael am_puck bm_george bm_fable"
DIR=data/kokoro/$MODEL
S3=s3://koldenworld-data-2/world/kokoro/$MODEL

mkdir -p "$DIR/onnx" "$DIR/voices" "$DIR/ort"
for f in config.json tokenizer.json tokenizer_config.json onnx/model_quantized.onnx onnx/model.onnx $(printf 'voices/%s.bin ' $VOICES); do
  [ -s "$DIR/$f" ] || curl -sfL -o "$DIR/$f" "$REPO/$f"
done
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.{mjs,wasm,jsep.mjs,jsep.wasm} "$DIR/ort/"

# Each kind with its own type: wasm must be application/wasm to compile as it streams, the runtime's .mjs JavaScript.
CACHE="public, max-age=31536000, immutable"
aws s3 sync "$DIR" "$S3" --exclude "*" --include "*.json" --content-type application/json --cache-control "$CACHE"
aws s3 sync "$DIR" "$S3" --exclude "*" --include "*.onnx" --include "*.bin" --content-type application/octet-stream --cache-control "$CACHE"
aws s3 sync "$DIR" "$S3" --exclude "*" --include "*.wasm" --content-type application/wasm --cache-control "$CACHE"
aws s3 sync "$DIR" "$S3" --exclude "*" --include "*.mjs" --content-type text/javascript --cache-control "$CACHE"
aws s3 ls --recursive --summarize --human-readable "$S3/" | tail -2
