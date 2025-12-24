import { describe, it, expect, vi, beforeEach } from 'vitest';
import { discoverSource, discoverDestination } from './discovery.js';
import { createMockClients } from '../test/mocks/appwrite.js';
import {
  mockDatabases,
  mockCollections,
  mockAttributes,
  mockIndexes,
  mockBuckets,
  mockDatabase1,
  mockCollection1,
  mockBucket1,
} from '../test/mocks/fixtures.js';

// Mock the database and storage modules
vi.mock('../appwrite/databases.js', () => ({
  listDatabases: vi.fn(),
  listCollections: vi.fn(),
  listAttributes: vi.fn(),
  listIndexes: vi.fn(),
  getDocumentCount: vi.fn(),
}));

vi.mock('../appwrite/storage.js', () => ({
  listBuckets: vi.fn(),
  getFileCount: vi.fn(),
}));

describe('discovery module', () => {
  let db: typeof import('../appwrite/databases.js');
  let storage: typeof import('../appwrite/storage.js');

  beforeEach(async () => {
    vi.clearAllMocks();
    db = await import('../appwrite/databases.js');
    storage = await import('../appwrite/storage.js');
  });

  describe('discoverSource', () => {
    it('should discover all databases with collections', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue(mockDatabases);
      vi.mocked(db.listCollections).mockResolvedValue(mockCollections);
      vi.mocked(db.listAttributes).mockResolvedValue(mockAttributes);
      vi.mocked(db.listIndexes).mockResolvedValue(mockIndexes);
      vi.mocked(db.getDocumentCount).mockResolvedValue(10);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      expect(result.databases).toHaveLength(2);
      expect(result.totalDatabases).toBe(2);
    });

    it('should fetch attributes for each collection', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([mockDatabase1]);
      vi.mocked(db.listCollections).mockResolvedValue([mockCollection1]);
      vi.mocked(db.listAttributes).mockResolvedValue(mockAttributes);
      vi.mocked(db.listIndexes).mockResolvedValue(mockIndexes);
      vi.mocked(db.getDocumentCount).mockResolvedValue(5);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      expect(db.listAttributes).toHaveBeenCalledWith(clients, 'db-001', 'col-001');
      expect(result.databases[0].collections[0].attributes).toHaveLength(4);
    });

    it('should fetch indexes for each collection', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([mockDatabase1]);
      vi.mocked(db.listCollections).mockResolvedValue([mockCollection1]);
      vi.mocked(db.listAttributes).mockResolvedValue(mockAttributes);
      vi.mocked(db.listIndexes).mockResolvedValue(mockIndexes);
      vi.mocked(db.getDocumentCount).mockResolvedValue(5);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      expect(db.listIndexes).toHaveBeenCalledWith(clients, 'db-001', 'col-001');
      expect(result.databases[0].collections[0].indexes).toHaveLength(2);
    });

    it('should count documents per collection', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([mockDatabase1]);
      vi.mocked(db.listCollections).mockResolvedValue([mockCollection1]);
      vi.mocked(db.listAttributes).mockResolvedValue(mockAttributes);
      vi.mocked(db.listIndexes).mockResolvedValue(mockIndexes);
      vi.mocked(db.getDocumentCount).mockResolvedValue(42);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      expect(result.databases[0].collections[0].documentCount).toBe(42);
      expect(result.totalDocuments).toBe(42);
    });

    it('should discover all buckets', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([]);
      vi.mocked(storage.listBuckets).mockResolvedValue(mockBuckets);
      vi.mocked(storage.getFileCount).mockResolvedValue(10);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      expect(result.buckets).toHaveLength(2);
      expect(result.totalBuckets).toBe(2);
    });

    it('should count files per bucket', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([]);
      vi.mocked(storage.listBuckets).mockResolvedValue([mockBucket1]);
      vi.mocked(storage.getFileCount).mockResolvedValue(25);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      expect(result.buckets[0].fileCount).toBe(25);
      expect(result.totalFiles).toBe(25);
    });

    it('should call onDatabaseFound callback with correct index/total', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue(mockDatabases);
      vi.mocked(db.listCollections).mockResolvedValue([]);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const onDatabaseFound = vi.fn();
      const clients = createMockClients();
      await discoverSource(clients, { onDatabaseFound });

      expect(onDatabaseFound).toHaveBeenCalledTimes(2);
      expect(onDatabaseFound).toHaveBeenNthCalledWith(1, 'Main Database', 1, 2);
      expect(onDatabaseFound).toHaveBeenNthCalledWith(2, 'Analytics', 2, 2);
    });

    it('should call onCollectionFound callback for each collection', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([mockDatabase1]);
      vi.mocked(db.listCollections).mockResolvedValue(mockCollections);
      vi.mocked(db.listAttributes).mockResolvedValue([]);
      vi.mocked(db.listIndexes).mockResolvedValue([]);
      vi.mocked(db.getDocumentCount).mockResolvedValue(0);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const onCollectionFound = vi.fn();
      const clients = createMockClients();
      await discoverSource(clients, { onCollectionFound });

      expect(onCollectionFound).toHaveBeenCalledTimes(2);
      expect(onCollectionFound).toHaveBeenCalledWith('Main Database', 'Users');
      expect(onCollectionFound).toHaveBeenCalledWith('Main Database', 'Posts');
    });

    it('should call onBucketFound callback with correct index/total', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([]);
      vi.mocked(storage.listBuckets).mockResolvedValue(mockBuckets);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const onBucketFound = vi.fn();
      const clients = createMockClients();
      await discoverSource(clients, { onBucketFound });

      expect(onBucketFound).toHaveBeenCalledTimes(2);
      expect(onBucketFound).toHaveBeenNthCalledWith(1, 'Avatars', 1, 2);
      expect(onBucketFound).toHaveBeenNthCalledWith(2, 'Documents', 2, 2);
    });

    it('should call onProgress callback with status messages', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([]);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const onProgress = vi.fn();
      const clients = createMockClients();
      await discoverSource(clients, { onProgress });

      expect(onProgress).toHaveBeenCalledWith('Discovering databases...');
      expect(onProgress).toHaveBeenCalledWith('Discovering storage buckets...');
    });

    it('should handle empty project (no databases, no buckets)', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([]);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      expect(result.databases).toHaveLength(0);
      expect(result.buckets).toHaveLength(0);
      expect(result.totalDatabases).toBe(0);
      expect(result.totalCollections).toBe(0);
      expect(result.totalDocuments).toBe(0);
      expect(result.totalBuckets).toBe(0);
      expect(result.totalFiles).toBe(0);
    });

    it('should calculate totalCollections correctly', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue(mockDatabases);
      vi.mocked(db.listCollections).mockResolvedValue(mockCollections);
      vi.mocked(db.listAttributes).mockResolvedValue([]);
      vi.mocked(db.listIndexes).mockResolvedValue([]);
      vi.mocked(db.getDocumentCount).mockResolvedValue(0);
      vi.mocked(storage.listBuckets).mockResolvedValue([]);
      vi.mocked(storage.getFileCount).mockResolvedValue(0);

      const clients = createMockClients();
      const result = await discoverSource(clients);

      // 2 databases * 2 collections each = 4 total
      expect(result.totalCollections).toBe(4);
    });
  });

  describe('discoverDestination', () => {
    it('should use same logic as discoverSource', async () => {
      vi.mocked(db.listDatabases).mockResolvedValue([mockDatabase1]);
      vi.mocked(db.listCollections).mockResolvedValue([mockCollection1]);
      vi.mocked(db.listAttributes).mockResolvedValue(mockAttributes);
      vi.mocked(db.listIndexes).mockResolvedValue(mockIndexes);
      vi.mocked(db.getDocumentCount).mockResolvedValue(5);
      vi.mocked(storage.listBuckets).mockResolvedValue([mockBucket1]);
      vi.mocked(storage.getFileCount).mockResolvedValue(10);

      const clients = createMockClients();
      const result = await discoverDestination(clients);

      expect(result.databases).toHaveLength(1);
      expect(result.buckets).toHaveLength(1);
      expect(result.totalDatabases).toBe(1);
      expect(result.totalBuckets).toBe(1);
    });
  });
});
