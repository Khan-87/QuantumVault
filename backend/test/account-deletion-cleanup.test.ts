import { mockClient } from 'aws-sdk-client-mock';
import { S3Client, ListObjectVersionsCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { deleteObjectVersions } from '../lambdas/account-deletion-cleanup';
const s3 = mockClient(S3Client);
beforeEach(() => s3.reset());
test('removes all pages of exact-key versions and markers without touching adjacent keys', async () => {
 s3.on(ListObjectVersionsCommand).resolvesOnce({ Versions: [{Key:'a', VersionId:'1'},{Key:'a-other', VersionId:'bad'}], IsTruncated:true, NextKeyMarker:'a', NextVersionIdMarker:'1' }).resolvesOnce({ DeleteMarkers:[{Key:'a', VersionId:'2'}], IsTruncated:false }).resolvesOnce({});
 s3.on(DeleteObjectsCommand).resolves({});
 await deleteObjectVersions(new S3Client({}), 'bucket', 'a');
 const calls = s3.commandCalls(DeleteObjectsCommand);
 expect(calls.map(x => x.args[0].input.Delete?.Objects)).toEqual([[{Key:'a',VersionId:'1'}],[{Key:'a',VersionId:'2'}]]);
 expect(s3.commandCalls(ListObjectVersionsCommand)).toHaveLength(3);
 expect(s3.commandCalls(ListObjectVersionsCommand)[1].args[0].input.VersionIdMarker).toBeUndefined();
});
test('fails on partial object deletion instead of claiming completion', async () => {
 s3.on(ListObjectVersionsCommand).resolves({Versions:[{Key:'a',VersionId:'1'}]});
 s3.on(DeleteObjectsCommand).resolves({Errors:[{Key:'a',VersionId:'1',Code:'AccessDenied'}]});
 await expect(deleteObjectVersions(new S3Client({}), 'bucket', 'a')).rejects.toThrow('retry required');
});
