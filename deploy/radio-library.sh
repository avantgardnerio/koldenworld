#!/usr/bin/env bash
# Puts the radio's library on S3: every run's songs (s3://koldenworld-data-2/radio/runs/, kept in data/radio/runs/)
# made into the stations on the air (tools/radio/library.py) at s3://koldenworld-data-2/world/radio/v<version>/, which
# the browser loads from /world/radio/ (CloudFront straight from the bucket; cellgen locally). Files never change
# under a version: a new library is a new version, and RADIO_VERSION in packages/viewer/src/radio.ts follows it.
#
#   deploy/radio-library.sh <version>
#
# Credentials: as deploy.sh's (AWS_PROFILE=koldenworld by default).
set -euo pipefail
cd "$(dirname "$0")/.."

export AWS_PROFILE="${AWS_PROFILE-koldenworld}"
[ -n "$AWS_PROFILE" ] || unset AWS_PROFILE
export AWS_REGION=us-east-2 AWS_DEFAULT_REGION=us-east-2

version="${1:?library version}"
S3=s3://koldenworld-data-2/world/radio/v$version
if aws s3 ls "$S3/catalog.json" >/dev/null; then
  echo "$S3 exists: a new library is a new version" >&2
  exit 1
fi

aws s3 sync s3://koldenworld-data-2/radio/runs/ data/radio/runs/ --exclude "*" --include "*.json" --include "*.mp3" \
  --only-show-errors
rm -rf data/radio/library
python3 -I tools/radio/library.py data/radio/library data/radio/runs

CACHE="public, max-age=31536000, immutable"
aws s3 sync data/radio/library "$S3" --exclude "*" --include "*.mp3" --content-type audio/mpeg --cache-control "$CACHE" \
  --only-show-errors
aws s3 cp data/radio/library/catalog.json "$S3/catalog.json" --content-type application/json --cache-control "$CACHE" \
  --only-show-errors
aws s3 ls --recursive --summarize --human-readable "$S3/" | tail -2
