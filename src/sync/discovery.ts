import { AppwriteClients } from '../appwrite/client.js';
import * as db from '../appwrite/databases.js';
import * as storage from '../appwrite/storage.js';
import { DiscoveryResult, DiscoveredDatabase, DiscoveredBucket } from './types.js';

export interface DiscoveryCallbacks {
  onDatabaseFound?: (name: string, index: number, total: number) => void;
  onCollectionFound?: (dbName: string, collName: string) => void;
  onBucketFound?: (name: string, index: number, total: number) => void;
  onProgress?: (message: string) => void;
}

export async function discoverSource(
  clients: AppwriteClients,
  callbacks?: DiscoveryCallbacks
): Promise<DiscoveryResult> {
  const result: DiscoveryResult = {
    databases: [],
    buckets: [],
    totalDatabases: 0,
    totalCollections: 0,
    totalDocuments: 0,
    totalBuckets: 0,
    totalFiles: 0,
  };

  callbacks?.onProgress?.('Discovering databases...');
  const databases = await db.listDatabases(clients);
  result.totalDatabases = databases.length;

  for (let i = 0; i < databases.length; i++) {
    const database = databases[i];
    callbacks?.onDatabaseFound?.(database.name, i + 1, databases.length);

    const discoveredDb: DiscoveredDatabase = {
      info: database,
      collections: [],
    };

    const collections = await db.listCollections(clients, database.$id);

    for (const collection of collections) {
      callbacks?.onCollectionFound?.(database.name, collection.name);

      const attributes = await db.listAttributes(clients, database.$id, collection.$id);
      const indexes = await db.listIndexes(clients, database.$id, collection.$id);
      const documentCount = await db.getDocumentCount(clients, database.$id, collection.$id);

      discoveredDb.collections.push({
        info: collection,
        attributes,
        indexes,
        documentCount,
      });

      result.totalCollections++;
      result.totalDocuments += documentCount;
    }

    result.databases.push(discoveredDb);
  }

  callbacks?.onProgress?.('Discovering storage buckets...');
  const buckets = await storage.listBuckets(clients);
  result.totalBuckets = buckets.length;

  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i];
    callbacks?.onBucketFound?.(bucket.name, i + 1, buckets.length);

    const fileCount = await storage.getFileCount(clients, bucket.$id);

    const discoveredBucket: DiscoveredBucket = {
      info: bucket,
      fileCount,
    };

    result.buckets.push(discoveredBucket);
    result.totalFiles += fileCount;
  }

  return result;
}

export async function discoverDestination(
  clients: AppwriteClients,
  callbacks?: DiscoveryCallbacks
): Promise<DiscoveryResult> {
  return discoverSource(clients, callbacks);
}
