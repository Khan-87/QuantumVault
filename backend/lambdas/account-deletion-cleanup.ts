import { S3Client, ListObjectVersionsCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';

/** General-purpose S3 buckets list keys lexically. Drain the exact key from the first
 * page before any longer adjacent keys; do not retain markers for deleted versions. */
export async function deleteObjectVersions(s3: S3Client, bucket: string, key: string): Promise<void> {
  while (true) {
    const page = await s3.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: key, MaxKeys: 1000 }));
    const objects = [...(page.Versions || []), ...(page.DeleteMarkers || [])]
      .filter(item => item.Key === key).map(item => ({ Key: item.Key!, VersionId: item.VersionId! }));
    if (!objects.length) return;
    if (objects.some(item => !item.VersionId)) throw new Error('Storage version is missing');
    const result = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
    if (result.Errors?.length) throw new Error('Storage deletion incomplete; retry required');
  }
}
