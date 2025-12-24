import { describe, it, expect, vi, beforeEach } from 'vitest';
import { computeDiff, getDiffSummary } from './diff.js';
import { createMockClients } from '../test/mocks/appwrite.js';
import {
  mockDiscoveryResult,
  emptyDiscoveryResult,
  emptyDiffResult,
  mockDiffResultWithNewItems,
  mockDiffResultWithConflicts,
  mockDatabase1,
  mockCollection1,
  mockAttributes,
  mockIndexes,
  mockDocument1,
  mockDocument1Modified,
  mockDocument2,
  mockBucket1,
  mockFile1,
  mockFile1Modified,
  mockFile2,
} from '../test/mocks/fixtures.js';
import type { DiscoveryResult, DiffResult } from './types.js';

// Mock the database and storage modules
vi.mock('../appwrite/databases.js', () => ({
  listDocuments: vi.fn(),
}));

vi.mock('../appwrite/storage.js', () => ({
  listFiles: vi.fn(),
}));

describe('diff module', () => {
  let db: typeof import('../appwrite/databases.js');
  let storage: typeof import('../appwrite/storage.js');

  beforeEach(async () => {
    vi.clearAllMocks();
    db = await import('../appwrite/databases.js');
    storage = await import('../appwrite/storage.js');
  });

  describe('getDiffSummary', () => {
    it('should count new databases correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithNewItems);
      expect(summary.newDatabases).toBe(1);
    });

    it('should count new collections correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithNewItems);
      expect(summary.newCollections).toBe(1);
    });

    it('should count new attributes correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithNewItems);
      expect(summary.newAttributes).toBe(4);
    });

    it('should count new indexes correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithNewItems);
      expect(summary.newIndexes).toBe(2);
    });

    it('should count new documents correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithNewItems);
      expect(summary.newDocuments).toBe(2);
    });

    it('should count changed documents correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithConflicts);
      expect(summary.changedDocuments).toBe(1);
    });

    it('should count unchanged documents correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithConflicts);
      expect(summary.unchangedDocuments).toBe(1);
    });

    it('should count new buckets correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithNewItems);
      expect(summary.newBuckets).toBe(1);
    });

    it('should count new files correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithNewItems);
      expect(summary.newFiles).toBe(2);
    });

    it('should count changed/unchanged files correctly', () => {
      const summary = getDiffSummary(mockDiffResultWithConflicts);
      expect(summary.changedFiles).toBe(1);
      expect(summary.unchangedFiles).toBe(1);
    });

    it('should handle empty diff result', () => {
      const summary = getDiffSummary(emptyDiffResult);

      expect(summary.newDatabases).toBe(0);
      expect(summary.newCollections).toBe(0);
      expect(summary.newAttributes).toBe(0);
      expect(summary.newIndexes).toBe(0);
      expect(summary.newDocuments).toBe(0);
      expect(summary.changedDocuments).toBe(0);
      expect(summary.unchangedDocuments).toBe(0);
      expect(summary.newBuckets).toBe(0);
      expect(summary.newFiles).toBe(0);
      expect(summary.changedFiles).toBe(0);
      expect(summary.unchangedFiles).toBe(0);
    });
  });

  describe('computeDiff', () => {
    it('should identify databases to create (exist in source, not in dest)', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        emptyDiscoveryResult
      );

      expect(result.databases.toCreate).toHaveLength(1);
      expect(result.databases.toCreate[0].id).toBe('db-001');
    });

    it('should identify existing databases (same ID)', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.databases.existing).toHaveLength(1);
      expect(result.databases.toCreate).toHaveLength(0);
    });

    it('should identify collections to create', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        emptyDiscoveryResult
      );

      expect(result.collections.toCreate).toHaveLength(1);
    });

    it('should identify attributes to create', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        emptyDiscoveryResult
      );

      expect(result.attributes.toCreate).toHaveLength(4);
    });

    it('should identify existing attributes', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.attributes.existing).toHaveLength(4);
      expect(result.attributes.toCreate).toHaveLength(0);
    });

    it('should identify indexes to create', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        emptyDiscoveryResult
      );

      expect(result.indexes.toCreate).toHaveLength(2);
    });

    it('should identify documents to create (new IDs)', async () => {
      vi.mocked(db.listDocuments)
        .mockResolvedValueOnce([mockDocument1, mockDocument2]) // source
        .mockResolvedValueOnce([]); // dest
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.documents.toCreate).toHaveLength(2);
    });

    it('should identify documents to update (same ID, different data)', async () => {
      vi.mocked(db.listDocuments)
        .mockResolvedValueOnce([mockDocument1]) // source
        .mockResolvedValueOnce([mockDocument1Modified]); // dest - different data
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.documents.toUpdate).toHaveLength(1);
      expect(result.documents.toUpdate[0].source.name).toBe('John Doe');
      expect(result.documents.toUpdate[0].dest?.name).toBe('John Updated');
    });

    it('should identify unchanged documents (same ID, same data)', async () => {
      vi.mocked(db.listDocuments)
        .mockResolvedValueOnce([mockDocument1]) // source
        .mockResolvedValueOnce([mockDocument1]); // dest - same data
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.documents.unchanged).toHaveLength(1);
    });

    it('should identify buckets to create', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        emptyDiscoveryResult
      );

      expect(result.buckets.toCreate).toHaveLength(1);
    });

    it('should identify existing buckets', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.buckets.existing).toHaveLength(1);
      expect(result.buckets.toCreate).toHaveLength(0);
    });

    it('should identify files to create (new IDs)', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles)
        .mockResolvedValueOnce([]) // dest files query
        .mockResolvedValueOnce([mockFile1, mockFile2]); // source files

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      // Create discovery with bucket that has no files in dest
      const sourceDisc = { ...mockDiscoveryResult };
      const destDisc: DiscoveryResult = {
        ...mockDiscoveryResult,
        buckets: [{ ...mockDiscoveryResult.buckets[0], fileCount: 0 }],
      };

      const result = await computeDiff(sourceClients, destClients, sourceDisc, destDisc);

      expect(result.files.toCreate).toHaveLength(2);
    });

    it('should identify files to update (same ID, different signature/size)', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles)
        .mockResolvedValueOnce([mockFile1Modified]) // dest files
        .mockResolvedValueOnce([mockFile1]); // source files

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.files.toUpdate).toHaveLength(1);
    });

    it('should identify unchanged files', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles)
        .mockResolvedValueOnce([mockFile1]) // dest files
        .mockResolvedValueOnce([mockFile1]); // source files - same

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.files.unchanged).toHaveLength(1);
    });

    it('should call onProgress callback', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();
      const onProgress = vi.fn();

      await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        emptyDiscoveryResult,
        { onProgress }
      );

      expect(onProgress).toHaveBeenCalledWith('Comparing databases...');
      expect(onProgress).toHaveBeenCalledWith('Comparing collections...');
      expect(onProgress).toHaveBeenCalledWith('Comparing documents...');
      expect(onProgress).toHaveBeenCalledWith('Comparing buckets...');
      expect(onProgress).toHaveBeenCalledWith('Comparing files...');
    });

    it('should call onPhase callback with correct counts', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();
      const onPhase = vi.fn();

      await computeDiff(
        sourceClients,
        destClients,
        mockDiscoveryResult,
        emptyDiscoveryResult,
        { onPhase }
      );

      expect(onPhase).toHaveBeenCalledWith('documents', 1, 1);
      expect(onPhase).toHaveBeenCalledWith('files', 1, 1);
    });

    it('should handle empty source discovery', async () => {
      vi.mocked(db.listDocuments).mockResolvedValue([]);
      vi.mocked(storage.listFiles).mockResolvedValue([]);

      const sourceClients = createMockClients();
      const destClients = createMockClients();

      const result = await computeDiff(
        sourceClients,
        destClients,
        emptyDiscoveryResult,
        mockDiscoveryResult
      );

      expect(result.databases.toCreate).toHaveLength(0);
      expect(result.collections.toCreate).toHaveLength(0);
      expect(result.documents.toCreate).toHaveLength(0);
      expect(result.buckets.toCreate).toHaveLength(0);
      expect(result.files.toCreate).toHaveLength(0);
    });
  });
});
