#!/usr/bin/env bash
# Follows a radio run (deploy/radio-run.sh): every station's state until all have ended, with each one's last log line
# as it goes; then where the songs are.
#
#   deploy/radio-logs.sh <job id>
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE-koldenworld}"
[ -n "$AWS_PROFILE" ] || unset AWS_PROFILE
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1
job="${1:?job id}"
size="$(aws batch describe-jobs --jobs "$job" --query 'jobs[0].arrayProperties.size' --output text)"
single=no  # one station is a plain job, not an array (radio-run.sh)
[ "$size" != None ] || { size=1; single=yes; }
stations="$(aws batch describe-jobs --jobs "$job" \
  --query "jobs[0].container.environment[?name=='STATIONS'].value | [0]" --output text)"

while :; do
  echo "== $(date -u +%H:%M:%S)"
  done=0
  for ((i = 0; i < size; i++)); do
    child="$job:$i"
    [ "$single" = no ] || child="$job"
    read -r status stream < <(aws batch describe-jobs --jobs "$child" \
      --query 'jobs[0].[status, container.logStreamName]' --output text)
    last=""
    if [ "$stream" != None ]; then
      last="$(aws logs get-log-events --log-group-name /koldenworld/radio --log-stream-name "$stream" \
        --limit 1 --query 'events[0].message' --output text 2>/dev/null || true)"
    fi
    printf '%-20s %-10s %s\n' "$(cut -d, -f$((i + 1)) <<<"$stations")" "$status" "${last:0:100}"
    case "$status" in SUCCEEDED | FAILED) done=$((done + 1)) ;; esac
  done
  [ "$done" -lt "$size" ] || break
  sleep 60
done
out="$(aws batch describe-jobs --jobs "$job" \
  --query "jobs[0].container.environment[?name=='OUT'].value | [0]" --output text)"
echo "songs: $out/"
