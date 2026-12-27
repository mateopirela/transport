// Uploads never confirmed (AWS14). Every presigned PUT of the files bucket
// (the storage signer's and the CFDI functions') tags the object with this
// tag; confirming removes it. The bucket's lifecycle rule (storage-stack.ts)
// deletes objects that still carry it after PENDING_UPLOAD_DAYS, so a file
// that was uploaded and never confirmed (no storage.objects row, unreadable)
// does not stay in S3. Kept apart from aws.ts so the CDK stack imports it
// without the AWS SDK.

export const PENDING_UPLOAD_TAG = { key: 'transport-upload', value: 'pending' } as const;

/** The x-amz-tagging value of a pending upload (URL-encoded query form). */
export const PENDING_UPLOAD_TAGGING = `${PENDING_UPLOAD_TAG.key}=${PENDING_UPLOAD_TAG.value}`;

/** Days a pending upload is kept before the lifecycle rule expires it. */
export const PENDING_UPLOAD_DAYS = 1;
