import { vi } from 'vitest';
import type { AppwriteClients } from '../../appwrite/client.js';
import type {
  DatabaseInfo,
  CollectionInfo,
  AttributeInfo,
  DocumentInfo,
  BucketInfo,
  FileInfo,
  IndexInfo,
} from '../../appwrite/types.js';

// ============================================================================
// Mock Response Helpers
// ============================================================================

interface PaginatedResponse<T> {
  total: number;
  [key: string]: T[] | number;
}

export function createPaginatedResponse<T>(items: T[], key: string): PaginatedResponse<T> {
  return {
    total: items.length,
    [key]: items,
  };
}

// ============================================================================
// Mock Client Factory
// ============================================================================

export interface MockClientOptions {
  databases?: DatabaseInfo[];
  collections?: Map<string, CollectionInfo[]>; // databaseId -> collections
  attributes?: Map<string, AttributeInfo[]>; // `${databaseId}/${collectionId}` -> attributes
  indexes?: Map<string, IndexInfo[]>; // `${databaseId}/${collectionId}` -> indexes
  documents?: Map<string, DocumentInfo[]>; // `${databaseId}/${collectionId}` -> documents
  buckets?: BucketInfo[];
  files?: Map<string, FileInfo[]>; // bucketId -> files
  isNew?: boolean;
}

export function createMockClients(options: MockClientOptions = {}): AppwriteClients {
  const {
    databases = [],
    collections = new Map(),
    attributes = new Map(),
    indexes = new Map(),
    documents = new Map(),
    buckets = [],
    files = new Map(),
    isNew = true,
  } = options;

  const mockDatabases = {
    list: vi.fn().mockImplementation(() => {
      return Promise.resolve(createPaginatedResponse(databases, 'databases'));
    }),

    listCollections: vi.fn().mockImplementation((databaseId: string) => {
      const cols = collections.get(databaseId) || [];
      return Promise.resolve(createPaginatedResponse(cols, 'collections'));
    }),

    listAttributes: vi.fn().mockImplementation((databaseId: string, collectionId: string) => {
      const key = `${databaseId}/${collectionId}`;
      const attrs = attributes.get(key) || [];
      return Promise.resolve(createPaginatedResponse(attrs, 'attributes'));
    }),

    listIndexes: vi.fn().mockImplementation((databaseId: string, collectionId: string) => {
      const key = `${databaseId}/${collectionId}`;
      const idxs = indexes.get(key) || [];
      return Promise.resolve(createPaginatedResponse(idxs, 'indexes'));
    }),

    listDocuments: vi.fn().mockImplementation((databaseId: string, collectionId: string) => {
      const key = `${databaseId}/${collectionId}`;
      const docs = documents.get(key) || [];
      return Promise.resolve(createPaginatedResponse(docs, 'documents'));
    }),

    create: vi.fn().mockResolvedValue({}),
    createCollection: vi.fn().mockResolvedValue({}),
    createStringAttribute: vi.fn().mockResolvedValue({}),
    createIntegerAttribute: vi.fn().mockResolvedValue({}),
    createFloatAttribute: vi.fn().mockResolvedValue({}),
    createBooleanAttribute: vi.fn().mockResolvedValue({}),
    createDatetimeAttribute: vi.fn().mockResolvedValue({}),
    createEmailAttribute: vi.fn().mockResolvedValue({}),
    createUrlAttribute: vi.fn().mockResolvedValue({}),
    createIpAttribute: vi.fn().mockResolvedValue({}),
    createEnumAttribute: vi.fn().mockResolvedValue({}),
    createRelationshipAttribute: vi.fn().mockResolvedValue({}),
    createDocument: vi.fn().mockResolvedValue({}),
    updateDocument: vi.fn().mockResolvedValue({}),
    createIndex: vi.fn().mockResolvedValue({}),

    getAttribute: vi.fn().mockImplementation((databaseId: string, collectionId: string, key: string) => {
      const mapKey = `${databaseId}/${collectionId}`;
      const attrs = attributes.get(mapKey) || [];
      const attr = attrs.find((a) => a.key === key);
      if (attr) {
        return Promise.resolve(attr);
      }
      return Promise.resolve({ status: 'available' });
    }),

    getIndex: vi.fn().mockImplementation((databaseId: string, collectionId: string, key: string) => {
      const mapKey = `${databaseId}/${collectionId}`;
      const idxs = indexes.get(mapKey) || [];
      const idx = idxs.find((i) => i.key === key);
      if (idx) {
        return Promise.resolve(idx);
      }
      return Promise.resolve({ status: 'available' });
    }),

    getDocument: vi.fn().mockImplementation((databaseId: string, collectionId: string, documentId: string) => {
      const key = `${databaseId}/${collectionId}`;
      const docs = documents.get(key) || [];
      const doc = docs.find((d) => d.$id === documentId);
      if (doc) {
        return Promise.resolve(doc);
      }
      return Promise.reject(new Error('Document not found'));
    }),
  };

  const mockStorage = {
    listBuckets: vi.fn().mockImplementation(() => {
      return Promise.resolve(createPaginatedResponse(buckets, 'buckets'));
    }),

    listFiles: vi.fn().mockImplementation((bucketId: string) => {
      const fileList = files.get(bucketId) || [];
      return Promise.resolve(createPaginatedResponse(fileList, 'files'));
    }),

    createBucket: vi.fn().mockResolvedValue({}),
    createFile: vi.fn().mockResolvedValue({}),
    deleteFile: vi.fn().mockResolvedValue(undefined),

    getFile: vi.fn().mockImplementation((bucketId: string, fileId: string) => {
      const fileList = files.get(bucketId) || [];
      const file = fileList.find((f) => f.$id === fileId);
      if (file) {
        return Promise.resolve(file);
      }
      return Promise.reject(new Error('File not found'));
    }),

    getFileDownload: vi.fn().mockImplementation(() => {
      return Promise.resolve(new ArrayBuffer(1024));
    }),
  };

  const mockClient = {
    setEndpoint: vi.fn().mockReturnThis(),
    setProject: vi.fn().mockReturnThis(),
    setKey: vi.fn().mockReturnThis(),
  };

  return {
    client: mockClient as any,
    databases: mockDatabases as any,
    storage: mockStorage as any,
    isNew,
  };
}

// ============================================================================
// Mock Response Setters
// ============================================================================

export function mockDatabaseListResponse(
  clients: AppwriteClients,
  databases: DatabaseInfo[],
  batchSize = 100
): void {
  let callCount = 0;
  (clients.databases.list as ReturnType<typeof vi.fn>).mockImplementation(() => {
    const start = callCount * batchSize;
    const batch = databases.slice(start, start + batchSize);
    callCount++;
    return Promise.resolve(createPaginatedResponse(batch, 'databases'));
  });
}

export function mockDocumentListResponse(
  clients: AppwriteClients,
  docs: DocumentInfo[],
  batchSize = 100
): void {
  let callCount = 0;
  (clients.databases.listDocuments as ReturnType<typeof vi.fn>).mockImplementation(() => {
    const start = callCount * batchSize;
    const batch = docs.slice(start, start + batchSize);
    callCount++;
    return Promise.resolve(createPaginatedResponse(batch, 'documents'));
  });
}

export function mockFileListResponse(
  clients: AppwriteClients,
  fileList: FileInfo[],
  batchSize = 100
): void {
  let callCount = 0;
  (clients.storage.listFiles as ReturnType<typeof vi.fn>).mockImplementation(() => {
    const start = callCount * batchSize;
    const batch = fileList.slice(start, start + batchSize);
    callCount++;
    return Promise.resolve(createPaginatedResponse(batch, 'files'));
  });
}

// ============================================================================
// Mock Error Helpers
// ============================================================================

export function mockApiError(message: string, code = 500): Error {
  const error = new Error(message);
  (error as any).code = code;
  (error as any).type = 'general_server_error';
  return error;
}

export function mockNotFoundError(resource: string): Error {
  const error = new Error(`${resource} not found`);
  (error as any).code = 404;
  (error as any).type = 'document_not_found';
  return error;
}

export function mockAuthError(): Error {
  const error = new Error('Invalid API Key');
  (error as any).code = 401;
  (error as any).type = 'general_unauthorized_scope';
  return error;
}

// ============================================================================
// Attribute Status Helpers
// ============================================================================

export function mockAttributePolling(
  clients: AppwriteClients,
  statuses: string[],
  attributeKey = 'name'
): void {
  let callIndex = 0;
  (clients.databases.listAttributes as ReturnType<typeof vi.fn>).mockImplementation(() => {
    const status = statuses[Math.min(callIndex, statuses.length - 1)];
    callIndex++;
    return Promise.resolve({
      attributes: [{ key: attributeKey, status }],
      total: 1,
    });
  });
}

export function mockIndexPolling(
  clients: AppwriteClients,
  statuses: string[],
  indexKey = 'name_idx'
): void {
  let callIndex = 0;
  (clients.databases.listIndexes as ReturnType<typeof vi.fn>).mockImplementation(() => {
    const status = statuses[Math.min(callIndex, statuses.length - 1)];
    callIndex++;
    return Promise.resolve({
      indexes: [{ key: indexKey, status }],
      total: 1,
    });
  });
}
