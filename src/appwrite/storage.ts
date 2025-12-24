import { Query, Compression } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import { AppwriteClients } from './client.js';
import { BucketInfo, FileInfo } from './types.js';

const BATCH_SIZE = 100;

export async function listBuckets(clients: AppwriteClients): Promise<BucketInfo[]> {
  const buckets: BucketInfo[] = [];
  let cursor: string | undefined;

  while (true) {
    const queries = [Query.limit(BATCH_SIZE)];
    if (cursor) queries.push(Query.cursorAfter(cursor));

    const response = await clients.storage.listBuckets(queries);
    buckets.push(...(response.buckets as unknown as BucketInfo[]));

    if (response.buckets.length < BATCH_SIZE) break;
    cursor = response.buckets[response.buckets.length - 1].$id;
  }

  return buckets;
}

export async function listFiles(
  clients: AppwriteClients,
  bucketId: string,
  onProgress?: (count: number) => void
): Promise<FileInfo[]> {
  const files: FileInfo[] = [];
  let cursor: string | undefined;

  while (true) {
    const queries = [Query.limit(BATCH_SIZE)];
    if (cursor) queries.push(Query.cursorAfter(cursor));

    const response = await clients.storage.listFiles(bucketId, queries);
    files.push(...(response.files as unknown as FileInfo[]));
    onProgress?.(files.length);

    if (response.files.length < BATCH_SIZE) break;
    cursor = response.files[response.files.length - 1].$id;
  }

  return files;
}

export async function getFileCount(clients: AppwriteClients, bucketId: string): Promise<number> {
  const response = await clients.storage.listFiles(bucketId, [Query.limit(1)]);
  return response.total;
}

export async function downloadFile(clients: AppwriteClients, bucketId: string, fileId: string): Promise<Buffer> {
  const result = await clients.storage.getFileDownload(bucketId, fileId);
  // Result is ArrayBuffer, convert to Buffer
  return Buffer.from(result as ArrayBuffer);
}

export async function createBucket(
  clients: AppwriteClients,
  bucketId: string,
  name: string,
  permissions: string[],
  fileSecurity: boolean,
  enabled: boolean,
  maximumFileSize: number,
  allowedFileExtensions: string[],
  compression: string,
  encryption: boolean,
  antivirus: boolean
): Promise<void> {
  await clients.storage.createBucket(
    bucketId,
    name,
    permissions,
    fileSecurity,
    enabled,
    maximumFileSize,
    allowedFileExtensions,
    compression as unknown as Compression,
    encryption,
    antivirus
  );
}

export async function uploadFile(
  clients: AppwriteClients,
  bucketId: string,
  fileId: string,
  fileName: string,
  fileData: Buffer,
  permissions: string[]
): Promise<void> {
  const inputFile = InputFile.fromBuffer(fileData, fileName);
  await clients.storage.createFile(
    bucketId,
    fileId,
    inputFile,
    permissions
  );
}

export async function getFile(clients: AppwriteClients, bucketId: string, fileId: string): Promise<FileInfo | null> {
  try {
    const file = await clients.storage.getFile(bucketId, fileId);
    return file as unknown as FileInfo;
  } catch {
    return null;
  }
}
