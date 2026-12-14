#!/usr/bin/env bash
# Copies the files of Supabase Storage to the files bucket of TransportStorage
# (AWS6, AWS11), in two separate steps so the two sets of credentials never
# meet:
#
#   bash infra/datacopy/copy-storage.sh download <dir>
#     READS the five buckets through Supabase's S3-compatible endpoint with
#     SOURCE_S3_ENDPOINT, SOURCE_S3_REGION, SOURCE_S3_ACCESS_KEY_ID and
#     SOURCE_S3_SECRET_ACCESS_KEY (only list and get: `aws s3 sync` from the
#     source to a local folder). Run it before the AWS role is assumed.
#
#   bash infra/datacopy/copy-storage.sh upload <dir> <storage_objects.tsv>
#     WRITES the folder to s3://<files bucket>/<bucket>/<path> (the layout of
#     infra/functions/storage-signer/README.md) with the AWS credentials of
#     the environment (the OIDC role), and checks that every row of
#     storage.objects in the dump has its file there, with the same size.
#
# The bucket comes from the SSM parameter of TransportStorage. Nothing of the
# files is printed: only counts.
set -euo pipefail

mode=${1:?usage: copy-storage.sh download <dir> | upload <dir> <storage_objects.tsv>}
dir=${2:?the local folder is required}
here=$(cd "$(dirname "$0")" && pwd)
# The file has no trailing newline, so read reports end of file: not an error.
IFS=, read -r -a buckets < "$here/buckets" || true

case "$mode" in
  download)
    : "${SOURCE_S3_ENDPOINT:?SOURCE_S3_ENDPOINT is required}"
    : "${SOURCE_S3_ACCESS_KEY_ID:?SOURCE_S3_ACCESS_KEY_ID is required}"
    : "${SOURCE_S3_SECRET_ACCESS_KEY:?SOURCE_S3_SECRET_ACCESS_KEY is required}"
    mkdir -p "$dir"
    chmod 700 "$dir"
    # Supabase's S3 endpoint needs path-style addressing.
    config=$(mktemp)
    trap 'rm -f "$config"' EXIT
    printf '[default]\ns3 =\n  addressing_style = path\n' > "$config"
    for bucket in "${buckets[@]}"; do
      mkdir -p "$dir/$bucket"
      # Only these variables reach the AWS CLI: never the job's own role.
      env -i PATH="$PATH" HOME="$HOME" \
        AWS_ACCESS_KEY_ID="$SOURCE_S3_ACCESS_KEY_ID" \
        AWS_SECRET_ACCESS_KEY="$SOURCE_S3_SECRET_ACCESS_KEY" \
        AWS_DEFAULT_REGION="${SOURCE_S3_REGION:-us-east-1}" \
        AWS_CONFIG_FILE="$config" AWS_SHARED_CREDENTIALS_FILE=/dev/null \
        AWS_REQUEST_CHECKSUM_CALCULATION=when_required \
        AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
        aws s3 sync "s3://$bucket" "$dir/$bucket" --endpoint-url "$SOURCE_S3_ENDPOINT" \
        --only-show-errors --no-progress
      echo "$bucket: $(find "$dir/$bucket" -type f | wc -l | tr -d ' ') files downloaded"
    done
    ;;

  upload)
    objects=${3:?the storage_objects.tsv of the dump is required}
    region=${AWS_REGION:?AWS_REGION is required}
    target=$(aws ssm get-parameter --region "$region" --name /transport/storage/bucket-name \
      --query Parameter.Value --output text)
    if [ -z "$target" ] || [ "$target" = "None" ]; then
      echo "::error::No files bucket (/transport/storage/bucket-name): is TransportStorage deployed?"
      exit 1
    fi
    for bucket in "${buckets[@]}"; do
      [ -d "$dir/$bucket" ] || continue
      # sync, not cp: a second run only sends what changed. The bucket's own
      # default encryption applies.
      aws s3 sync "$dir/$bucket" "s3://$target/$bucket" --region "$region" \
        --only-show-errors --no-progress
    done

    # Every file row of the dump must have its object, and the same size as
    # the local copy (columns of storage-objects.columns: 2 bucket, 3 name).
    listing=$(mktemp)
    trap 'rm -f "$listing"' EXIT
    aws s3api list-objects-v2 --region "$region" --bucket "$target" \
      --query 'Contents[].[Key, Size]' --output text > "$listing" || true
    missing=0
    total=0
    while IFS=$'\t' read -r _ bucket name _; do
      total=$((total + 1))
      key="$bucket/$name"
      local_file="$dir/$key"
      remote_size=$(awk -F'\t' -v k="$key" '$1 == k { print $2; exit }' "$listing")
      if [ ! -f "$local_file" ] || [ -z "$remote_size" ] ||
        [ "$remote_size" != "$(wc -c < "$local_file" | tr -d ' ')" ]; then
        missing=$((missing + 1))
      fi
    done < "$objects"
    echo "Files bucket: $total rows of storage.objects, $missing without the same file in S3"
    if [ "$missing" -gt 0 ]; then
      echo "::error::$missing file(s) of storage.objects are missing in S3 or differ in size."
      exit 1
    fi
    ;;

  *)
    echo "Unknown mode '$mode'." >&2
    exit 1
    ;;
esac
