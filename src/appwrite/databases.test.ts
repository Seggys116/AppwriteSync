import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  listDatabases,
  listCollections,
  listAttributes,
  listIndexes,
  listDocuments,
  getDocumentCount,
  createDatabase,
  createCollection,
  createAttribute,
  createIndex,
  createDocument,
  updateDocument,
  waitForAttribute,
  waitForIndex,
} from './databases.js';
import { createMockClients, mockAttributePolling } from '../test/mocks/appwrite.js';
import {
  mockDatabases,
  mockCollections,
  mockAttributes,
  mockIndexes,
  mockDocuments,
  mockStringAttribute,
  mockIntegerAttribute,
  mockBooleanAttribute,
  mockEmailAttribute,
  mockEnumAttribute,
  mockRelationshipAttribute,
  mockKeyIndex,
  createMockDatabaseList,
  createMockDocumentList,
} from '../test/mocks/fixtures.js';

describe('databases module', () => {
  describe('listDatabases', () => {
    it('should return all databases from paginated responses', async () => {
      const clients = createMockClients({ databases: mockDatabases });

      const result = await listDatabases(clients);

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('Main Database');
      expect(result[1].name).toBe('Analytics');
    });

    it('should handle empty database list', async () => {
      const clients = createMockClients({ databases: [] });

      const result = await listDatabases(clients);

      expect(result).toHaveLength(0);
    });

    it('should correctly accumulate across pagination', async () => {
      // Create 150 databases to test pagination (batch size is 100)
      const manyDatabases = createMockDatabaseList(150);
      const clients = createMockClients();

      let callCount = 0;
      (clients.databases.list as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const start = callCount * 100;
        const batch = manyDatabases.slice(start, start + 100);
        callCount++;
        return Promise.resolve({ databases: batch, total: 150 });
      });

      const result = await listDatabases(clients);

      expect(result).toHaveLength(150);
      expect(clients.databases.list).toHaveBeenCalledTimes(2);
    });
  });

  describe('listCollections', () => {
    it('should return all collections for database', async () => {
      const collectionsMap = new Map([['db-001', mockCollections]]);
      const clients = createMockClients({ collections: collectionsMap });

      const result = await listCollections(clients, 'db-001');

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('Users');
      expect(result[1].name).toBe('Posts');
    });

    it('should handle pagination correctly', async () => {
      const clients = createMockClients();
      const manyCollections = Array.from({ length: 150 }, (_, i) => ({
        ...mockCollections[0],
        $id: `col-${i}`,
        name: `Collection ${i}`,
      }));

      let callCount = 0;
      (clients.databases.listCollections as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const start = callCount * 100;
        const batch = manyCollections.slice(start, start + 100);
        callCount++;
        return Promise.resolve({ collections: batch, total: 150 });
      });

      const result = await listCollections(clients, 'db-001');

      expect(result).toHaveLength(150);
      expect(clients.databases.listCollections).toHaveBeenCalledTimes(2);
    });

    it('should return empty array for database with no collections', async () => {
      const clients = createMockClients({ collections: new Map() });

      const result = await listCollections(clients, 'db-001');

      expect(result).toHaveLength(0);
    });
  });

  describe('listAttributes', () => {
    it('should return all attributes for collection', async () => {
      const attrsMap = new Map([['db-001/col-001', mockAttributes]]);
      const clients = createMockClients({ attributes: attrsMap });

      const result = await listAttributes(clients, 'db-001', 'col-001');

      expect(result).toHaveLength(4);
      expect(result.map((a) => a.key)).toContain('name');
      expect(result.map((a) => a.key)).toContain('age');
    });

    it('should handle all attribute types correctly', async () => {
      const allTypes = [
        mockStringAttribute,
        mockIntegerAttribute,
        mockBooleanAttribute,
        mockEmailAttribute,
        mockEnumAttribute,
      ];
      const attrsMap = new Map([['db-001/col-001', allTypes]]);
      const clients = createMockClients({ attributes: attrsMap });

      const result = await listAttributes(clients, 'db-001', 'col-001');

      expect(result.find((a) => a.type === 'string')).toBeDefined();
      expect(result.find((a) => a.type === 'integer')).toBeDefined();
      expect(result.find((a) => a.type === 'boolean')).toBeDefined();
    });
  });

  describe('listIndexes', () => {
    it('should return all indexes for collection', async () => {
      const idxMap = new Map([['db-001/col-001', mockIndexes]]);
      const clients = createMockClients({ indexes: idxMap });

      const result = await listIndexes(clients, 'db-001', 'col-001');

      expect(result).toHaveLength(2);
      expect(result.map((i) => i.key)).toContain('name_idx');
      expect(result.map((i) => i.key)).toContain('email_unique');
    });
  });

  describe('listDocuments', () => {
    it('should paginate through all documents', async () => {
      const docsMap = new Map([['db-001/col-001', mockDocuments]]);
      const clients = createMockClients({ documents: docsMap });

      const result = await listDocuments(clients, 'db-001', 'col-001');

      expect(result).toHaveLength(2);
    });

    it('should call onProgress callback with count', async () => {
      const docsMap = new Map([['db-001/col-001', mockDocuments]]);
      const clients = createMockClients({ documents: docsMap });
      const onProgress = vi.fn();

      await listDocuments(clients, 'db-001', 'col-001', onProgress);

      expect(onProgress).toHaveBeenCalledWith(2);
    });

    it('should handle empty collection', async () => {
      const clients = createMockClients({ documents: new Map() });

      const result = await listDocuments(clients, 'db-001', 'col-001');

      expect(result).toHaveLength(0);
    });

    it('should handle pagination with many documents', async () => {
      const clients = createMockClients();
      const manyDocs = createMockDocumentList(250, 'col-001', 'db-001');

      let callCount = 0;
      (clients.databases.listDocuments as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const start = callCount * 100;
        const batch = manyDocs.slice(start, start + 100);
        callCount++;
        return Promise.resolve({ documents: batch, total: 250 });
      });

      const result = await listDocuments(clients, 'db-001', 'col-001');

      expect(result).toHaveLength(250);
      expect(clients.databases.listDocuments).toHaveBeenCalledTimes(3);
    });
  });

  describe('getDocumentCount', () => {
    it('should return total count without fetching all documents', async () => {
      const clients = createMockClients();
      (clients.databases.listDocuments as ReturnType<typeof vi.fn>).mockResolvedValue({
        documents: [mockDocuments[0]],
        total: 500,
      });

      const result = await getDocumentCount(clients, 'db-001', 'col-001');

      expect(result).toBe(500);
    });
  });

  describe('createDatabase', () => {
    it('should call databases.create with correct params', async () => {
      const clients = createMockClients();

      await createDatabase(clients, 'db-001', 'Test Database');

      expect(clients.databases.create).toHaveBeenCalledWith('db-001', 'Test Database');
    });
  });

  describe('createCollection', () => {
    it('should call databases.createCollection with permissions and settings', async () => {
      const clients = createMockClients();

      await createCollection(
        clients,
        'db-001',
        'col-001',
        'Test Collection',
        ['read("any")'],
        true
      );

      expect(clients.databases.createCollection).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'Test Collection',
        ['read("any")'],
        true
      );
    });
  });

  describe('createAttribute', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('should create string attribute with size parameter', async () => {
      const clients = createMockClients();

      await createAttribute(clients, 'db-001', 'col-001', mockStringAttribute);

      expect(clients.databases.createStringAttribute).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'name',
        255,
        true,
        null,
        false
      );
    });

    it('should create integer attribute with min/max', async () => {
      const clients = createMockClients();

      await createAttribute(clients, 'db-001', 'col-001', mockIntegerAttribute);

      expect(clients.databases.createIntegerAttribute).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'age',
        false,
        0,
        150,
        0,
        false
      );
    });

    it('should create boolean attribute with default', async () => {
      const clients = createMockClients();

      await createAttribute(clients, 'db-001', 'col-001', mockBooleanAttribute);

      expect(clients.databases.createBooleanAttribute).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'active',
        true,
        true,
        false
      );
    });

    it('should create email attribute correctly', async () => {
      const clients = createMockClients();

      await createAttribute(clients, 'db-001', 'col-001', {
        ...mockEmailAttribute,
        type: 'email',
      });

      expect(clients.databases.createEmailAttribute).toHaveBeenCalled();
    });

    it('should create enum attribute with elements array', async () => {
      const clients = createMockClients();

      await createAttribute(clients, 'db-001', 'col-001', {
        ...mockEnumAttribute,
        type: 'enum',
      });

      expect(clients.databases.createEnumAttribute).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'status',
        ['active', 'inactive', 'pending'],
        true,
        undefined,
        false
      );
    });

    it('should create relationship attribute with relation params', async () => {
      const clients = createMockClients();

      await createAttribute(clients, 'db-001', 'col-001', mockRelationshipAttribute);

      expect(clients.databases.createRelationshipAttribute).toHaveBeenCalled();
    });

    it('should throw error for unknown attribute type', async () => {
      const clients = createMockClients();
      const unknownAttr = { ...mockStringAttribute, type: 'unknown' };

      await expect(createAttribute(clients, 'db-001', 'col-001', unknownAttr)).rejects.toThrow(
        'Unknown attribute type: unknown'
      );
    });
  });

  describe('waitForAttribute', () => {
    it('should return true when status becomes available', async () => {
      const clients = createMockClients();
      mockAttributePolling(clients, ['processing', 'processing', 'available']);

      const result = await waitForAttribute(clients, 'db-001', 'col-001', 'name', 5000);

      expect(result).toBe(true);
    });

    it('should return false on timeout', async () => {
      const clients = createMockClients();
      mockAttributePolling(clients, ['processing', 'processing', 'processing']);

      const result = await waitForAttribute(clients, 'db-001', 'col-001', 'name', 1000);

      expect(result).toBe(false);
    }, 10000);

    it('should return false when status is failed', async () => {
      const clients = createMockClients();
      mockAttributePolling(clients, ['processing', 'failed']);

      const result = await waitForAttribute(clients, 'db-001', 'col-001', 'name', 5000);

      expect(result).toBe(false);
    });
  });

  describe('createIndex', () => {
    it('should create index with correct type and attributes', async () => {
      const clients = createMockClients();

      await createIndex(clients, 'db-001', 'col-001', mockKeyIndex);

      expect(clients.databases.createIndex).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'name_idx',
        'key',
        ['name'],
        ['ASC']
      );
    });
  });

  describe('waitForIndex', () => {
    it('should return true when status becomes available', async () => {
      const clients = createMockClients();
      let callCount = 0;
      (clients.databases.listIndexes as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const statuses = ['processing', 'available'];
        return Promise.resolve({
          indexes: [{ key: 'name_idx', status: statuses[Math.min(callCount++, 1)] }],
          total: 1,
        });
      });

      const result = await waitForIndex(clients, 'db-001', 'col-001', 'name_idx', 5000);

      expect(result).toBe(true);
    });

    it('should return false on timeout', async () => {
      const clients = createMockClients();
      (clients.databases.listIndexes as ReturnType<typeof vi.fn>).mockResolvedValue({
        indexes: [{ key: 'name_idx', status: 'processing' }],
        total: 1,
      });

      const result = await waitForIndex(clients, 'db-001', 'col-001', 'name_idx', 1000);

      expect(result).toBe(false);
    }, 10000);

    it('should return false when status is failed', async () => {
      const clients = createMockClients();
      (clients.databases.listIndexes as ReturnType<typeof vi.fn>).mockResolvedValue({
        indexes: [{ key: 'name_idx', status: 'failed' }],
        total: 1,
      });

      const result = await waitForIndex(clients, 'db-001', 'col-001', 'name_idx', 5000);

      expect(result).toBe(false);
    });
  });

  describe('createDocument', () => {
    it('should create document with data and permissions', async () => {
      const clients = createMockClients();
      const data = { name: 'Test', value: 123 };

      await createDocument(clients, 'db-001', 'col-001', 'doc-001', data, ['read("any")']);

      expect(clients.databases.createDocument).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'doc-001',
        data,
        ['read("any")']
      );
    });
  });

  describe('updateDocument', () => {
    it('should update document data correctly', async () => {
      const clients = createMockClients();
      const data = { name: 'Updated', value: 456 };

      await updateDocument(clients, 'db-001', 'col-001', 'doc-001', data);

      expect(clients.databases.updateDocument).toHaveBeenCalledWith(
        'db-001',
        'col-001',
        'doc-001',
        data
      );
    });
  });
});
