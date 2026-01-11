/**
 * API-based File Transfer
 *
 * Transfers files between Appwrite instances using the Storage API.
 * After transfer, updates the database to restore original timestamps.
 */

import { Client, Storage } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import type {
  ApiConfig,
  ProgressCallback,
  FileTransferResult,
  FileMetadata,
} from '../types.js';
import type { DatabaseConnection } from '../db/connection.js';

/**
 * Normalize endpoint URL to ensure it ends with /v1
 */
function normalizeEndpoint(endpoint: string): string {
  let url = endpoint.trim();
  if (url.endsWith('/')) url = url.slice(0, -1);
  if (!url.endsWith('/v1')) url = url + '/v1';
  return url;
}

/**
 * Create Storage client from config
 */
export function createStorageClient(config: ApiConfig): Storage {
  const client = new Client()
    .setEndpoint(normalizeEndpoint(config.endpoint))
    .setProject(config.projectId)
    .setKey(config.apiKey)
    .setSelfSigned(config.selfSigned ?? false);

  return new Storage(client);
}

/**
 * Transfer a single file via API
 *
 * Flow:
 * 1. Get file info from source API
 * 2. Download file content from source
 * 3. Upload to destination
 * 4. Return source timestamps for DB update
 */
export async function transferFileViaApi(
  sourceStorage: Storage,
  destStorage: Storage,
  sourceBucketId: string,
  destBucketId: string,
  fileId: string,
  permissions?: string[]
): Promise<FileTransferResult> {
  try {
    // 1. Get file info from source
    const fileInfo = await sourceStorage.getFile(sourceBucketId, fileId);

    // 2. Download file content as ArrayBuffer
    const fileData = await sourceStorage.getFileDownload(sourceBucketId, fileId);

    // Convert ArrayBuffer to Buffer for InputFile
    const buffer = Buffer.from(fileData);

    // 3. Create InputFile from buffer
    const inputFile = InputFile.fromBuffer(buffer, fileInfo.name);

    // 4. Upload to destination with same ID
    await destStorage.createFile(
      destBucketId,
      fileId,
      inputFile,
      permissions
    );

    return {
      fileId,
      bucketId: destBucketId,
      success: true,
      sourceTimestamps: {
        createdAt: new Date(fileInfo.$createdAt),
        updatedAt: new Date(fileInfo.$updatedAt),
      },
    };
  } catch (error) {
    return {
      fileId,
      bucketId: destBucketId,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Update file timestamps in destination database
 *
 * After API upload creates file with current timestamps,
 * we update the DB to restore original timestamps.
 */
export async function updateFileTimestamps(
  destDb: DatabaseConnection,
  destProjectInternalId: string,
  destBucketInternalId: string,
  fileId: string,
  createdAt: Date,
  updatedAt: Date
): Promise<void> {
  const tableName = `_${destProjectInternalId}_bucket_${destBucketInternalId}`;

  await destDb.query(
    `UPDATE \`${tableName}\`
     SET _createdAt = ?, _updatedAt = ?
     WHERE _uid = ?`,
    [createdAt, updatedAt, fileId]
  );
}

/**
 * Transfer all files for a bucket
 */
export async function transferBucketFiles(
  sourceStorage: Storage,
  destStorage: Storage,
  sourceBucketId: string,
  destBucketId: string,
  sourceDb: DatabaseConnection,
  destDb: DatabaseConnection,
  sourceProjectInternalId: string,
  destProjectInternalId: string,
  sourceBucketInternalId: string,
  destBucketInternalId: string,
  onProgress?: ProgressCallback
): Promise<{
  transferred: number;
  failed: number;
  skipped: number;
  errors: Array<{ fileId: string; error: string }>;
}> {
  const result = {
    transferred: 0,
    failed: 0,
    skipped: 0,
    errors: [] as Array<{ fileId: string; error: string }>,
  };

  // Get list of files from source bucket via API
  let files: Array<{ $id: string; $permissions: string[] }> = [];
  let cursor: string | undefined;

  do {
    const response = await sourceStorage.listFiles(
      sourceBucketId,
      undefined,        // queries
      cursor            // search cursor
    );

    files.push(...response.files.map(f => ({
      $id: f.$id,
      $permissions: f.$permissions,
    })));

    // Check if there are more files
    if (response.files.length > 0 && response.total > files.length) {
      cursor = response.files[response.files.length - 1].$id;
    } else {
      cursor = undefined;
    }
  } while (cursor);

  const total = files.length;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];

    if (onProgress) {
      onProgress({
        phase: 'storage',
        resource: 'files',
        current: i + 1,
        total,
        message: `Transferring file ${i + 1}/${total}: ${file.$id}`,
      });
    }

    // Check if file already exists in destination
    try {
      await destStorage.getFile(destBucketId, file.$id);
      // File exists, skip
      result.skipped++;
      continue;
    } catch {
      // File doesn't exist, proceed with transfer
    }

    // Transfer file
    const transferResult = await transferFileViaApi(
      sourceStorage,
      destStorage,
      sourceBucketId,
      destBucketId,
      file.$id,
      file.$permissions
    );

    if (transferResult.success) {
      result.transferred++;

      // Update timestamps in DB if we have the source timestamps
      if (transferResult.sourceTimestamps) {
        try {
          await updateFileTimestamps(
            destDb,
            destProjectInternalId,
            destBucketInternalId,
            file.$id,
            transferResult.sourceTimestamps.createdAt,
            transferResult.sourceTimestamps.updatedAt
          );
        } catch (err) {
          // Log timestamp update error but don't fail the transfer
          result.errors.push({
            fileId: file.$id,
            error: `Timestamp update failed: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    } else {
      result.failed++;
      if (transferResult.error) {
        result.errors.push({
          fileId: file.$id,
          error: transferResult.error,
        });
      }
    }
  }

  return result;
}

/**
 * Get file metadata from source database
 */
export async function getFileMetadataFromDb(
  sourceDb: DatabaseConnection,
  projectInternalId: string,
  bucketInternalId: string,
  fileId: string
): Promise<FileMetadata | null> {
  const tableName = `_${projectInternalId}_bucket_${bucketInternalId}`;

  const rows = await sourceDb.query(
    `SELECT * FROM \`${tableName}\` WHERE _uid = ?`,
    [fileId]
  ) as FileMetadata[];

  return rows.length > 0 ? rows[0] : null;
}

/**
 * List all files in a bucket from database
 */
export async function listBucketFilesFromDb(
  db: DatabaseConnection,
  projectInternalId: string,
  bucketInternalId: string
): Promise<FileMetadata[]> {
  const tableName = `_${projectInternalId}_bucket_${bucketInternalId}`;

  try {
    const rows = await db.query(
      `SELECT * FROM \`${tableName}\``
    ) as FileMetadata[];

    return rows;
  } catch {
    return [];
  }
}
