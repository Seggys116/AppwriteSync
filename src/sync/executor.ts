import { AppwriteClients } from '../appwrite/client.js';
import * as dbOps from '../appwrite/databases.js';
import * as storageOps from '../appwrite/storage.js';
import { extractDataFields } from '../appwrite/types.js';
import { DiffResult, ProgressCallback, ConflictHandler, ConflictResolution } from './types.js';

export interface ExecutorOptions {
  onProgress: ProgressCallback;
  conflictHandler: ConflictHandler;
  onError?: (error: Error, context: string) => Promise<'retry' | 'skip' | 'abort'>;
}

export interface SyncError {
  phase: string;
  item: string;
  action: string;
  error: string;
  details?: string;
}

export async function executeSyncPlan(
  sourceClients: AppwriteClients,
  destClients: AppwriteClients,
  diff: DiffResult,
  options: ExecutorOptions
): Promise<{ success: boolean; errors: SyncError[] }> {
  const errors: SyncError[] = [];
  const { onProgress, conflictHandler, onError } = options;

  const addError = (phase: string, item: string, action: string, error: Error) => {
    const syncError: SyncError = {
      phase,
      item,
      action,
      error: error.message,
      details: (error as any).response?.message || (error as any).code || undefined,
    };
    errors.push(syncError);
  };

  const totalDbs = diff.databases.toCreate.length;
  for (let i = 0; i < diff.databases.toCreate.length; i++) {
    const item = diff.databases.toCreate[i];
    onProgress({ phase: 'databases', current: i + 1, total: totalDbs, currentItem: item.source.name });

    try {
      await dbOps.createDatabase(destClients, item.source.$id, item.source.name);
    } catch (error) {
      const errorAction = await handleError(error as Error, `Create database ${item.source.name}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('databases', item.source.name, 'create', error as Error);
    }
  }

  const totalColls = diff.collections.toCreate.length;
  for (let i = 0; i < diff.collections.toCreate.length; i++) {
    const item = diff.collections.toCreate[i];
    onProgress({ phase: 'collections', current: i + 1, total: totalColls, currentItem: item.source.name });

    try {
      await dbOps.createCollection(
        destClients,
        item.source.databaseId,
        item.source.$id,
        item.source.name,
        item.source.$permissions,
        item.source.documentSecurity
      );
    } catch (error) {
      const errorAction = await handleError(error as Error, `Create collection ${item.source.name}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('collections', item.source.name, 'create', error as Error);
    }
  }

  const totalAttrs = diff.attributes.toCreate.length;
  for (let i = 0; i < diff.attributes.toCreate.length; i++) {
    const item = diff.attributes.toCreate[i];
    onProgress({ phase: 'attributes', current: i + 1, total: totalAttrs, currentItem: `${item.source.collectionId}.${item.source.key}` });

    try {
      await dbOps.createAttribute(
        destClients,
        item.source.databaseId,
        item.source.collectionId,
        item.source
      );

      const ready = await dbOps.waitForAttribute(
        destClients,
        item.source.databaseId,
        item.source.collectionId,
        item.source.key
      );

      if (!ready) {
        addError('attributes', item.source.key, 'wait', new Error('Attribute failed to become available (timeout or failed status)'));
      }
    } catch (error) {
      const errorAction = await handleError(error as Error, `Create attribute ${item.source.key}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('attributes', `${item.source.collectionId}.${item.source.key}`, 'create', error as Error);
    }
  }

  const totalIndexes = diff.indexes.toCreate.length;
  for (let i = 0; i < diff.indexes.toCreate.length; i++) {
    const item = diff.indexes.toCreate[i];
    onProgress({ phase: 'indexes', current: i + 1, total: totalIndexes, currentItem: `${item.source.collectionId}.${item.source.key}` });

    try {
      await dbOps.createIndex(
        destClients,
        item.source.databaseId,
        item.source.collectionId,
        item.source
      );

      const ready = await dbOps.waitForIndex(
        destClients,
        item.source.databaseId,
        item.source.collectionId,
        item.source.key
      );

      if (!ready) {
        addError('indexes', item.source.key, 'wait', new Error('Index failed to become available (timeout or failed status)'));
      }
    } catch (error) {
      const errorAction = await handleError(error as Error, `Create index ${item.source.key}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('indexes', `${item.source.collectionId}.${item.source.key}`, 'create', error as Error);
    }
  }

  const totalDocs = diff.documents.toCreate.length + diff.documents.toUpdate.length;
  let docProgress = 0;

  for (const item of diff.documents.toCreate) {
    docProgress++;
    onProgress({ phase: 'documents', current: docProgress, total: totalDocs, currentItem: item.id });

    try {
      const data = extractDataFields(item.source);
      await dbOps.createDocument(
        destClients,
        item.source.$databaseId,
        item.source.$collectionId,
        item.source.$id,
        data,
        item.source.$permissions
      );
    } catch (error) {
      const errorAction = await handleError(error as Error, `Create document ${item.id}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('documents', `${item.source.$collectionId}/${item.id}`, 'create', error as Error);
    }
  }

  for (const item of diff.documents.toUpdate) {
    docProgress++;
    onProgress({ phase: 'documents', current: docProgress, total: totalDocs, currentItem: `${item.id} (conflict)` });

    try {
      const resolution = await conflictHandler.handleDocumentConflict(item);

      if (resolution === 'overwrite') {
        const data = extractDataFields(item.source);
        await dbOps.updateDocument(
          destClients,
          item.source.$databaseId,
          item.source.$collectionId,
          item.source.$id,
          data
        );
      }
    } catch (error) {
      const errorAction = await handleError(error as Error, `Update document ${item.id}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('documents', `${item.source.$collectionId}/${item.id}`, 'update', error as Error);
    }
  }

  const totalBuckets = diff.buckets.toCreate.length;
  for (let i = 0; i < diff.buckets.toCreate.length; i++) {
    const item = diff.buckets.toCreate[i];
    onProgress({ phase: 'buckets', current: i + 1, total: totalBuckets, currentItem: item.source.name });

    try {
      await storageOps.createBucket(
        destClients,
        item.source.$id,
        item.source.name,
        item.source.$permissions,
        item.source.fileSecurity,
        item.source.enabled,
        item.source.maximumFileSize,
        item.source.allowedFileExtensions,
        item.source.compression,
        item.source.encryption,
        item.source.antivirus
      );
    } catch (error) {
      const errorAction = await handleError(error as Error, `Create bucket ${item.source.name}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('buckets', item.source.name, 'create', error as Error);
    }
  }

  const totalFiles = diff.files.toCreate.length + diff.files.toUpdate.length;
  let fileProgress = 0;

  for (const item of diff.files.toCreate) {
    fileProgress++;
    onProgress({ phase: 'files', current: fileProgress, total: totalFiles, currentItem: item.source.name });

    try {
      const fileData = await storageOps.downloadFile(sourceClients, item.source.bucketId, item.source.$id);
      await storageOps.uploadFile(
        destClients,
        item.source.bucketId,
        item.source.$id,
        item.source.name,
        fileData,
        item.source.$permissions
      );
    } catch (error) {
      const errorAction = await handleError(error as Error, `Upload file ${item.source.name}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('files', `${item.source.bucketId}/${item.source.name}`, 'upload', error as Error);
    }
  }

  for (const item of diff.files.toUpdate) {
    fileProgress++;
    onProgress({ phase: 'files', current: fileProgress, total: totalFiles, currentItem: `${item.source.name} (conflict)` });

    try {
      const resolution = await conflictHandler.handleFileConflict(item);

      if (resolution === 'overwrite') {
        try {
          await destClients.storage.deleteFile(item.source.bucketId, item.source.$id);
        } catch {
        }

        const fileData = await storageOps.downloadFile(sourceClients, item.source.bucketId, item.source.$id);
        await storageOps.uploadFile(
          destClients,
          item.source.bucketId,
          item.source.$id,
          item.source.name,
          fileData,
          item.source.$permissions
        );
      }
    } catch (error) {
      const errorAction = await handleError(error as Error, `Update file ${item.source.name}`, onError);
      if (errorAction === 'abort') return { success: false, errors };
      if (errorAction === 'skip') addError('files', `${item.source.bucketId}/${item.source.name}`, 'update', error as Error);
    }
  }

  return { success: errors.length === 0, errors };
}

async function handleError(
  error: Error,
  context: string,
  handler?: (error: Error, context: string) => Promise<'retry' | 'skip' | 'abort'>
): Promise<'retry' | 'skip' | 'abort'> {
  if (handler) {
    return handler(error, context);
  }
  console.error(`Error in ${context}: ${error.message}`);
  return 'skip';
}
