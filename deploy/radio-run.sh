#!/usr/bin/env bash
# Makes songs for the car radio as an AWS Batch array job (deploy/radio-batch.yml): builds the image (docker/radio,
# with tools/radio) tagged with the commit, updates the stack to it, and submits one child job per station, each on
# its own GPU instance, each writing and performing <songs> songs. Each run writes to its own folder,
#   s3://koldenworld-data-2/radio/runs/<UTC time>-<tag>/<station>/<station>-NNN.{txt,json,mp3}
# and the instances go away when their station is done.
#
#   deploy/radio-run.sh <songs> [station...]      default: the radio's thirteen stations
#   RADIO_SEED=5000 deploy/radio-run.sh 20         other songs than the default seeds give
#
# Follow it with deploy/radio-logs.sh <job id>. Credentials as deploy.sh's. The stack is in us-east-1 (GPU quota);
# the bucket is in us-east-2.
set -euo pipefail
cd "$(dirname "$0")/.."

export AWS_PROFILE="${AWS_PROFILE-koldenworld}"
[ -n "$AWS_PROFILE" ] || unset AWS_PROFILE
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1

songs="${1:?songs per station}"
shift
stations=("$@")
# The radio (tools/radio/lyrics_write.py's STYLES less the scenes it can't do; Zentropy instead of Christian).
[ ${#stations[@]} -gt 0 ] || stations=(rap-en country-en rnb-en pop-en classic-rock-en alt-rock-en classic-soul-en
  zentropy-en latin-urban-es regional-mexican-es bluegrass-en outlaw-country-en ska-en)
bucket=koldenworld-data-2

output() {  # key
  aws cloudformation describe-stacks --stack-name koldenworld-radio \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

# Immutable tags: the commit, and a timestamp when the tree has uncommitted changes.
tag="$(git rev-parse --short=12 HEAD)"
git diff --quiet HEAD -- || tag="$tag-dirty-$(date -u +%Y%m%d%H%M%S)"
account="$(aws sts get-caller-identity --query Account --output text)"
repo="$account.dkr.ecr.$AWS_REGION.amazonaws.com/koldenworld-radio"

echo "stack, image $repo:$tag"
vpc="$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)"
subnets="$(aws ec2 describe-subnets --filters Name=default-for-az,Values=true \
  --query 'Subnets[].SubnetId' --output text | tr '\t' ,)"
aws cloudformation deploy --stack-name koldenworld-radio --template-file deploy/radio-batch.yml \
  --parameter-overrides "ImageUri=$repo:$tag" "VpcId=$vpc" "Subnets=$subnets" \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset

aws ecr get-login-password | docker login --username AWS --password-stdin "${repo%%/*}"
docker build --build-context tools=tools/radio --build-arg "VERSION=$tag" --tag "$repo:$tag" docker/radio
docker push "$repo:$tag"

run="$(date -u +%Y%m%dT%H%M%SZ)-$tag"
out="s3://$bucket/radio/runs/$run"
list="$(IFS=,; echo "${stations[*]}")"
# An array job needs two children at least; one station is a plain job (its index defaults to 0).
array=()
[ ${#stations[@]} -lt 2 ] || array=(--array-properties "size=${#stations[@]}")
job="$(aws batch submit-job --job-name "radio-$(date -u +%Y%m%dT%H%M%S)" \
  --job-queue "$(output JobQueue)" --job-definition "$(output JobDefinition)" \
  "${array[@]}" \
  --container-overrides "{\"environment\": [{\"name\": \"STATIONS\", \"value\": \"$list\"},
    {\"name\": \"SONGS\", \"value\": \"$songs\"}, {\"name\": \"SEED\", \"value\": \"${RADIO_SEED:-1000}\"},
    {\"name\": \"OUT\", \"value\": \"$out\"}]}" \
  --query jobId --output text)"
echo "job $job: ${#stations[@]} stations × $songs songs → $out"
echo "follow: deploy/radio-logs.sh $job"
