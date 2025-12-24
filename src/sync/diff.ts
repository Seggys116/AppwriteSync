import { AppwriteClients } from '../appwrite/client.js';
import * as db from '../appwrite/databases.js';
import * as storage from '../appwrite/storage.js';
import { DocumentInfo, FileInfo, documentsMatch } from '../appwrite/types.js';
import { DiscoveryResult, DiffResult, DiffItem } from './types.js';

export interface DiffCallbacks {
  onProgress?: (message: string) => void;
  onPhase?: (phase: string, current: number, total: number) => void;
}

export async function computeDiff(
  sourceClients: AppwriteClients,
  destClients: AppwriteClients,
  sourceDiscovery: DiscoveryResult,
  destDiscovery: DiscoveryResult,
  callbacks?: DiffCallbacks
): Promise<DiffResult> {
  const result: DiffResult = {
    databases: { toCreate: [], existing: [] },
    collections: { toCreate: [], existing: [] },
    attributes: { toCreate: [], existing: [] },
    indexes: { toCreate: [], existing: [] },
    documents: { toCreate: [], toUpdate: [], unchanged: [] },
    buckets: { toCreate: [], existing: [] },
    files: { toCreate: [], toUpdate: [], unchanged: [] },
  };

  const destDatabaseIds = new Set(destDiscovery.databases.map(d => d.info.$id));
  const destCollectionMap = new Map<string, Set<string>>();
  const destAttributeMap = new Map<string, Set<string>>();
  const destIndexMap = new Map<string, Set<string>>();
  const destBucketIds = new Set(destDiscovery.buckets.map(b => b.info.$id));

  for (const destDb of destDiscovery.databases) {
    destCollectionMap.set(destDb.info.$id, new Set(destDb.collections.map(c => c.info.$id)));
    for (const coll of destDb.collections) {
      const collKey = `${destDb.info.$id}:${coll.info.$id}`;
      destAttributeMap.set(collKey, new Set(coll.attributes.map(a => a.key)));
      destIndexMap.set(collKey, new Set(coll.indexes.map(i => i.key)));
    }
  }

  callbacks?.onProgress?.('Comparing databases...');

  for (const sourceDb of sourceDiscovery.databases) {
    if (destDatabaseIds.has(sourceDb.info.$id)) {
      result.databases.existing.push({ id: sourceDb.info.$id, source: sourceDb.info });
    } else {
      result.databases.toCreate.push({ id: sourceDb.info.$id, source: sourceDb.info });
    }
  }

  callbacks?.onProgress?.('Comparing collections...');

  for (const sourceDb of sourceDiscovery.databases) {
    const destCollections = destCollectionMap.get(sourceDb.info.$id) || new Set();

    for (const sourceColl of sourceDb.collections) {
      const collWithDb = { ...sourceColl.info, databaseId: sourceDb.info.$id };

      if (destCollections.has(sourceColl.info.$id)) {
        result.collections.existing.push({ id: sourceColl.info.$id, source: collWithDb });
      } else {
        result.collections.toCreate.push({ id: sourceColl.info.$id, source: collWithDb });
      }

      const collKey = `${sourceDb.info.$id}:${sourceColl.info.$id}`;
      const destAttrs = destAttributeMap.get(collKey) || new Set();

      for (const attr of sourceColl.attributes) {
        const attrWithContext = { ...attr, databaseId: sourceDb.info.$id, collectionId: sourceColl.info.$id };
        if (destAttrs.has(attr.key)) {
          result.attributes.existing.push({ id: attr.key, source: attrWithContext });
        } else {
          result.attributes.toCreate.push({ id: attr.key, source: attrWithContext });
        }
      }

      const destIdxs = destIndexMap.get(collKey) || new Set();
      for (const idx of sourceColl.indexes) {
        const idxWithContext = { ...idx, databaseId: sourceDb.info.$id, collectionId: sourceColl.info.$id };
        if (destIdxs.has(idx.key)) {
          result.indexes.existing.push({ id: idx.key, source: idxWithContext });
        } else {
          result.indexes.toCreate.push({ id: idx.key, source: idxWithContext });
        }
      }
    }
  }

  callbacks?.onProgress?.('Comparing documents...');

  let docIndex = 0;
  const totalCollections = sourceDiscovery.databases.reduce((sum, d) => sum + d.collections.length, 0);

  for (const sourceDb of sourceDiscovery.databases) {
    for (const sourceColl of sourceDb.collections) {
      docIndex++;
      callbacks?.onPhase?.('documents', docIndex, totalCollections);

      try {
        const sourceDocuments = await db.listDocuments(
          sourceClients,
          sourceDb.info.$id,
          sourceColl.info.$id
        );

        const destCollExists = destCollectionMap.get(sourceDb.info.$id)?.has(sourceColl.info.$id);

        if (!destCollExists) {
          for (const doc of sourceDocuments) {
            result.documents.toCreate.push({ id: doc.$id, source: doc });
          }
          continue;
        }

        let destDocuments: DocumentInfo[] = [];
        try {
          destDocuments = await db.listDocuments(
            destClients,
            sourceDb.info.$id,
            sourceColl.info.$id
          );
        } catch {
          callbacks?.onProgress?.(`Warning: Could not read destination collection ${sourceColl.info.$id}, treating as new`);
          for (const doc of sourceDocuments) {
            result.documents.toCreate.push({ id: doc.$id, source: doc });
          }
          continue;
        }

        const destDocMap = new Map<string, DocumentInfo>();
        for (const doc of destDocuments) {
          destDocMap.set(doc.$id, doc);
        }

        for (const sourceDoc of sourceDocuments) {
          const destDoc = destDocMap.get(sourceDoc.$id);

          if (!destDoc) {
            result.documents.toCreate.push({ id: sourceDoc.$id, source: sourceDoc });
          } else if (documentsMatch(sourceDoc, destDoc)) {
            result.documents.unchanged.push({ id: sourceDoc.$id, source: sourceDoc, dest: destDoc });
          } else {
            result.documents.toUpdate.push({ id: sourceDoc.$id, source: sourceDoc, dest: destDoc });
          }
        }
      } catch (error) {
        callbacks?.onProgress?.(`Error comparing collection ${sourceColl.info.$id}: ${(error as Error).message}`);
      }
    }
  }

  callbacks?.onProgress?.('Comparing buckets...');

  for (const sourceBucket of sourceDiscovery.buckets) {
    if (destBucketIds.has(sourceBucket.info.$id)) {
      result.buckets.existing.push({ id: sourceBucket.info.$id, source: sourceBucket.info });
    } else {
      result.buckets.toCreate.push({ id: sourceBucket.info.$id, source: sourceBucket.info });
    }
  }

  callbacks?.onProgress?.('Comparing files...');

  const destFileMap = new Map<string, Map<string, FileInfo>>();
  for (const destBucket of destDiscovery.buckets) {
    const files = await storage.listFiles(destClients, destBucket.info.$id);
    const fileMap = new Map<string, FileInfo>();
    for (const file of files) {
      fileMap.set(file.$id, file);
    }
    destFileMap.set(destBucket.info.$id, fileMap);
  }

  let bucketIndex = 0;
  for (const sourceBucket of sourceDiscovery.buckets) {
    bucketIndex++;
    callbacks?.onPhase?.('files', bucketIndex, sourceDiscovery.buckets.length);

    const sourceFiles = await storage.listFiles(sourceClients, sourceBucket.info.$id);
    const destFiles = destFileMap.get(sourceBucket.info.$id) || new Map();

    for (const sourceFile of sourceFiles) {
      const fileWithBucket = { ...sourceFile, bucketId: sourceBucket.info.$id };
      const destFile = destFiles.get(sourceFile.$id);

      if (!destFile) {
        result.files.toCreate.push({ id: sourceFile.$id, source: fileWithBucket });
      } else if (sourceFile.signature === destFile.signature && sourceFile.sizeOriginal === destFile.sizeOriginal) {
        result.files.unchanged.push({ id: sourceFile.$id, source: fileWithBucket, dest: { ...destFile, bucketId: sourceBucket.info.$id } });
      } else {
        result.files.toUpdate.push({ id: sourceFile.$id, source: fileWithBucket, dest: { ...destFile, bucketId: sourceBucket.info.$id } });
      }
    }
  }

  return result;
}

export function getDiffSummary(diff: DiffResult): {
  newDatabases: number;
  newCollections: number;
  newAttributes: number;
  newIndexes: number;
  newDocuments: number;
  changedDocuments: number;
  unchangedDocuments: number;
  newBuckets: number;
  newFiles: number;
  changedFiles: number;
  unchangedFiles: number;
} {
  return {
    newDatabases: diff.databases.toCreate.length,
    newCollections: diff.collections.toCreate.length,
    newAttributes: diff.attributes.toCreate.length,
    newIndexes: diff.indexes.toCreate.length,
    newDocuments: diff.documents.toCreate.length,
    changedDocuments: diff.documents.toUpdate.length,
    unchangedDocuments: diff.documents.unchanged.length,
    newBuckets: diff.buckets.toCreate.length,
    newFiles: diff.files.toCreate.length,
    changedFiles: diff.files.toUpdate.length,
    unchangedFiles: diff.files.unchanged.length,
  };
}

export type { DiffResult };
