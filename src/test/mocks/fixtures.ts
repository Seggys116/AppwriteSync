import type { Profile, Config } from '../../config/config.js';
import type {
  DatabaseInfo,
  CollectionInfo,
  AttributeInfo,
  DocumentInfo,
  BucketInfo,
  FileInfo,
  IndexInfo,
} from '../../appwrite/types.js';
import type {
  DiscoveryResult,
  DiscoveredDatabase,
  DiscoveredCollection,
  DiscoveredBucket,
  DiffResult,
  DiffItem,
} from '../../sync/types.js';

// ============================================================================
// Profiles
// ============================================================================

export const mockOldProfile: Profile = {
  name: 'Source Project',
  endpoint: 'https://old.appwrite.io/v1',
  projectId: 'old-project-id',
  apiKey: 'old-api-key-12345',
  version: 'old',
};

export const mockNewProfile: Profile = {
  name: 'Destination Project',
  endpoint: 'https://new.appwrite.io/v1',
  projectId: 'new-project-id',
  apiKey: 'new-api-key-67890',
  version: 'new',
};

export const mockConfig: Config = {
  profiles: [mockOldProfile, mockNewProfile],
  lastUsed: {
    source: 'Source Project',
    destination: 'Destination Project',
  },
};

export const emptyConfig: Config = {
  profiles: [],
  lastUsed: {
    source: null,
    destination: null,
  },
};

// ============================================================================
// Databases
// ============================================================================

export const mockDatabase1: DatabaseInfo = {
  $id: 'db-001',
  name: 'Main Database',
  $createdAt: '2024-01-01T00:00:00.000Z',
  $updatedAt: '2024-01-02T00:00:00.000Z',
};

export const mockDatabase2: DatabaseInfo = {
  $id: 'db-002',
  name: 'Analytics',
  $createdAt: '2024-01-03T00:00:00.000Z',
  $updatedAt: '2024-01-04T00:00:00.000Z',
};

export const mockDatabases: DatabaseInfo[] = [mockDatabase1, mockDatabase2];

// ============================================================================
// Collections
// ============================================================================

export const mockCollection1: CollectionInfo = {
  $id: 'col-001',
  $databaseId: 'db-001',
  name: 'Users',
  enabled: true,
  documentSecurity: false,
  $createdAt: '2024-01-01T00:00:00.000Z',
  $updatedAt: '2024-01-02T00:00:00.000Z',
  $permissions: ['read("any")', 'write("users")'],
};

export const mockCollection2: CollectionInfo = {
  $id: 'col-002',
  $databaseId: 'db-001',
  name: 'Posts',
  enabled: true,
  documentSecurity: true,
  $createdAt: '2024-01-01T00:00:00.000Z',
  $updatedAt: '2024-01-02T00:00:00.000Z',
  $permissions: ['read("any")'],
};

export const mockCollections: CollectionInfo[] = [mockCollection1, mockCollection2];

// ============================================================================
// Attributes
// ============================================================================

export const mockStringAttribute: AttributeInfo = {
  key: 'name',
  type: 'string',
  status: 'available',
  required: true,
  array: false,
  size: 255,
  default: null,
};

export const mockIntegerAttribute: AttributeInfo = {
  key: 'age',
  type: 'integer',
  status: 'available',
  required: false,
  array: false,
  min: 0,
  max: 150,
  default: 0,
};

export const mockBooleanAttribute: AttributeInfo = {
  key: 'active',
  type: 'boolean',
  status: 'available',
  required: true,
  array: false,
  default: true,
};

export const mockEmailAttribute: AttributeInfo = {
  key: 'email',
  type: 'string',
  status: 'available',
  required: true,
  array: false,
  format: 'email',
};

export const mockEnumAttribute: AttributeInfo = {
  key: 'status',
  type: 'string',
  status: 'available',
  required: true,
  array: false,
  format: 'enum',
  elements: ['active', 'inactive', 'pending'],
};

export const mockRelationshipAttribute: AttributeInfo = {
  key: 'posts',
  type: 'relationship',
  status: 'available',
  required: false,
  array: true,
  relatedCollection: 'col-002',
  relationType: 'oneToMany',
  twoWay: true,
  twoWayKey: 'author',
  onDelete: 'setNull',
  side: 'parent',
};

export const mockAttributes: AttributeInfo[] = [
  mockStringAttribute,
  mockIntegerAttribute,
  mockBooleanAttribute,
  mockEmailAttribute,
];

// ============================================================================
// Indexes
// ============================================================================

export const mockKeyIndex: IndexInfo = {
  key: 'name_idx',
  type: 'key',
  status: 'available',
  attributes: ['name'],
  orders: ['ASC'],
};

export const mockUniqueIndex: IndexInfo = {
  key: 'email_unique',
  type: 'unique',
  status: 'available',
  attributes: ['email'],
  orders: ['ASC'],
};

export const mockFulltextIndex: IndexInfo = {
  key: 'name_fulltext',
  type: 'fulltext',
  status: 'available',
  attributes: ['name'],
};

export const mockIndexes: IndexInfo[] = [mockKeyIndex, mockUniqueIndex];

// ============================================================================
// Documents
// ============================================================================

export const mockDocument1: DocumentInfo = {
  $id: 'doc-001',
  $collectionId: 'col-001',
  $databaseId: 'db-001',
  $createdAt: '2024-01-01T00:00:00.000Z',
  $updatedAt: '2024-01-02T00:00:00.000Z',
  $permissions: ['read("any")'],
  name: 'John Doe',
  age: 30,
  active: true,
  email: 'john@example.com',
};

export const mockDocument2: DocumentInfo = {
  $id: 'doc-002',
  $collectionId: 'col-001',
  $databaseId: 'db-001',
  $createdAt: '2024-01-03T00:00:00.000Z',
  $updatedAt: '2024-01-04T00:00:00.000Z',
  $permissions: ['read("any")'],
  name: 'Jane Smith',
  age: 25,
  active: true,
  email: 'jane@example.com',
};

// Document with different data but same ID (for conflict testing)
export const mockDocument1Modified: DocumentInfo = {
  ...mockDocument1,
  $updatedAt: '2024-02-01T00:00:00.000Z',
  name: 'John Updated',
  age: 31,
};

export const mockDocuments: DocumentInfo[] = [mockDocument1, mockDocument2];

// ============================================================================
// Buckets
// ============================================================================

export const mockBucket1: BucketInfo = {
  $id: 'bucket-001',
  name: 'Avatars',
  enabled: true,
  maximumFileSize: 10485760, // 10MB
  allowedFileExtensions: ['jpg', 'png', 'gif'],
  compression: 'gzip',
  encryption: true,
  antivirus: true,
  fileSecurity: false,
  $createdAt: '2024-01-01T00:00:00.000Z',
  $updatedAt: '2024-01-02T00:00:00.000Z',
  $permissions: ['read("any")', 'write("users")'],
};

export const mockBucket2: BucketInfo = {
  $id: 'bucket-002',
  name: 'Documents',
  enabled: true,
  maximumFileSize: 52428800, // 50MB
  allowedFileExtensions: ['pdf', 'doc', 'docx'],
  compression: 'none',
  encryption: true,
  antivirus: true,
  fileSecurity: true,
  $createdAt: '2024-01-03T00:00:00.000Z',
  $updatedAt: '2024-01-04T00:00:00.000Z',
  $permissions: ['read("users")'],
};

export const mockBuckets: BucketInfo[] = [mockBucket1, mockBucket2];

// ============================================================================
// Files
// ============================================================================

export const mockFile1: FileInfo = {
  $id: 'file-001',
  bucketId: 'bucket-001',
  name: 'avatar.png',
  signature: 'abc123def456',
  mimeType: 'image/png',
  sizeOriginal: 102400, // 100KB
  chunksTotal: 1,
  chunksUploaded: 1,
  $createdAt: '2024-01-01T00:00:00.000Z',
  $updatedAt: '2024-01-02T00:00:00.000Z',
  $permissions: ['read("any")'],
};

export const mockFile2: FileInfo = {
  $id: 'file-002',
  bucketId: 'bucket-001',
  name: 'profile.jpg',
  signature: 'xyz789ghi012',
  mimeType: 'image/jpeg',
  sizeOriginal: 204800, // 200KB
  chunksTotal: 1,
  chunksUploaded: 1,
  $createdAt: '2024-01-03T00:00:00.000Z',
  $updatedAt: '2024-01-04T00:00:00.000Z',
  $permissions: ['read("any")'],
};

// File with different signature/size (for conflict testing)
export const mockFile1Modified: FileInfo = {
  ...mockFile1,
  signature: 'modified123',
  sizeOriginal: 153600, // 150KB
  $updatedAt: '2024-02-01T00:00:00.000Z',
};

export const mockFiles: FileInfo[] = [mockFile1, mockFile2];

// ============================================================================
// Discovery Results
// ============================================================================

export const mockDiscoveredCollection: DiscoveredCollection = {
  info: mockCollection1,
  attributes: mockAttributes,
  indexes: mockIndexes,
  documentCount: 2,
};

export const mockDiscoveredDatabase: DiscoveredDatabase = {
  info: mockDatabase1,
  collections: [mockDiscoveredCollection],
};

export const mockDiscoveredBucket: DiscoveredBucket = {
  info: mockBucket1,
  fileCount: 2,
};

export const mockDiscoveryResult: DiscoveryResult = {
  databases: [mockDiscoveredDatabase],
  buckets: [mockDiscoveredBucket],
  totalDatabases: 1,
  totalCollections: 1,
  totalDocuments: 2,
  totalBuckets: 1,
  totalFiles: 2,
};

export const emptyDiscoveryResult: DiscoveryResult = {
  databases: [],
  buckets: [],
  totalDatabases: 0,
  totalCollections: 0,
  totalDocuments: 0,
  totalBuckets: 0,
  totalFiles: 0,
};

// ============================================================================
// Diff Results
// ============================================================================

export const emptyDiffResult: DiffResult = {
  databases: { toCreate: [], existing: [] },
  collections: { toCreate: [], existing: [] },
  attributes: { toCreate: [], existing: [] },
  indexes: { toCreate: [], existing: [] },
  documents: { toCreate: [], toUpdate: [], unchanged: [] },
  buckets: { toCreate: [], existing: [] },
  files: { toCreate: [], toUpdate: [], unchanged: [] },
};

export const mockDiffResultWithNewItems: DiffResult = {
  databases: {
    toCreate: [{ id: mockDatabase1.$id, source: mockDatabase1 }],
    existing: [],
  },
  collections: {
    toCreate: [{ id: mockCollection1.$id, source: { ...mockCollection1, databaseId: mockDatabase1.$id } }],
    existing: [],
  },
  attributes: {
    toCreate: mockAttributes.map((attr) => ({
      id: attr.key,
      source: { ...attr, databaseId: mockDatabase1.$id, collectionId: mockCollection1.$id },
    })),
    existing: [],
  },
  indexes: {
    toCreate: mockIndexes.map((idx) => ({
      id: idx.key,
      source: { ...idx, databaseId: mockDatabase1.$id, collectionId: mockCollection1.$id },
    })),
    existing: [],
  },
  documents: {
    toCreate: mockDocuments.map((doc) => ({ id: doc.$id, source: doc })),
    toUpdate: [],
    unchanged: [],
  },
  buckets: {
    toCreate: [{ id: mockBucket1.$id, source: mockBucket1 }],
    existing: [],
  },
  files: {
    toCreate: mockFiles.map((file) => ({ id: file.$id, source: { ...file, bucketId: mockBucket1.$id } })),
    toUpdate: [],
    unchanged: [],
  },
};

export const mockDiffResultWithConflicts: DiffResult = {
  ...emptyDiffResult,
  documents: {
    toCreate: [],
    toUpdate: [
      {
        id: mockDocument1.$id,
        source: mockDocument1,
        dest: mockDocument1Modified,
      },
    ],
    unchanged: [{ id: mockDocument2.$id, source: mockDocument2, dest: mockDocument2 }],
  },
  files: {
    toCreate: [],
    toUpdate: [
      {
        id: mockFile1.$id,
        source: { ...mockFile1, bucketId: mockBucket1.$id },
        dest: { ...mockFile1Modified, bucketId: mockBucket1.$id },
      },
    ],
    unchanged: [
      {
        id: mockFile2.$id,
        source: { ...mockFile2, bucketId: mockBucket1.$id },
        dest: { ...mockFile2, bucketId: mockBucket1.$id },
      },
    ],
  },
};

// ============================================================================
// Helper Functions
// ============================================================================

export function createMockDatabaseList(count: number): DatabaseInfo[] {
  return Array.from({ length: count }, (_, i) => ({
    $id: `db-${String(i + 1).padStart(3, '0')}`,
    name: `Database ${i + 1}`,
    $createdAt: '2024-01-01T00:00:00.000Z',
    $updatedAt: '2024-01-02T00:00:00.000Z',
  }));
}

export function createMockDocumentList(count: number, collectionId: string, databaseId: string): DocumentInfo[] {
  return Array.from({ length: count }, (_, i) => ({
    $id: `doc-${String(i + 1).padStart(3, '0')}`,
    $collectionId: collectionId,
    $databaseId: databaseId,
    $createdAt: '2024-01-01T00:00:00.000Z',
    $updatedAt: '2024-01-02T00:00:00.000Z',
    $permissions: ['read("any")'],
    name: `Document ${i + 1}`,
    value: i,
  }));
}

export function createMockFileList(count: number, bucketId: string): FileInfo[] {
  return Array.from({ length: count }, (_, i) => ({
    $id: `file-${String(i + 1).padStart(3, '0')}`,
    bucketId,
    name: `file-${i + 1}.txt`,
    signature: `sig-${i + 1}`,
    mimeType: 'text/plain',
    sizeOriginal: 1024 * (i + 1),
    chunksTotal: 1,
    chunksUploaded: 1,
    $createdAt: '2024-01-01T00:00:00.000Z',
    $updatedAt: '2024-01-02T00:00:00.000Z',
    $permissions: ['read("any")'],
  }));
}
