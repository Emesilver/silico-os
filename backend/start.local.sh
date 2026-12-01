#!/bin/sh
set -eu

cd "$(dirname "$0")"
unset AWS_PROFILE AWS_SESSION_TOKEN
export AWS_ACCESS_KEY_ID=local
export AWS_SECRET_ACCESS_KEY=local
export AWS_DEFAULT_REGION=us-east-1
export AWS_REGION=us-east-1

exec sam local start-api --config-env local
