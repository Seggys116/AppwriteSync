import { DatabaseInfo, CollectionInfo, AttributeInfo, DocumentInfo, BucketInfo, FileInfo, IndexInfo } from '../appwrite/types.js';

export interface DiscoveredCollection {
  info: CollectionInfo;
  attributes: AttributeInfo[];
  indexes: IndexInfo[];
  documentCount: number;
}

export interface DiscoveredDatabase {
  info: DatabaseInfo;
  collections: DiscoveredCollection[];
}

export interface DiscoveredBucket {
  info: BucketInfo;
  fileCount: number;
}

export interface DiscoveryResult {
  databases: DiscoveredDatabase[];
  buckets: DiscoveredBucket[];
  totalDatabases: number;
  totalCollections: number;
  totalDocuments: number;
  totalBuckets: number;
  totalFiles: number;
}

export interface DiffItem<T> {
  id: string;
  source: T;
  dest?: T;
}

export interface DiffResult {
  databases: {
    toCreate: DiffItem<DatabaseInfo>[];
    existing: DiffItem<DatabaseInfo>[];
  };
  collections: {
    toCreate: DiffItem<CollectionInfo & { databaseId: string }>[];
    existing: DiffItem<CollectionInfo & { databaseId: string }>[];
  };
  attributes: {
    toCreate: DiffItem<AttributeInfo & { databaseId: string; collectionId: string }>[];
    existing: DiffItem<AttributeInfo & { databaseId: string; collectionId: string }>[];
  };
  indexes: {
    toCreate: DiffItem<IndexInfo & { databaseId: string; collectionId: string }>[];
    existing: DiffItem<IndexInfo & { databaseId: string; collectionId: string }>[];
  };
  documents: {
    toCreate: DiffItem<DocumentInfo>[];
    toUpdate: DiffItem<DocumentInfo>[];  // Different data (prompt user)
    unchanged: DiffItem<DocumentInfo>[];
  };
  buckets: {
    toCreate: DiffItem<BucketInfo>[];
    existing: DiffItem<BucketInfo>[];
  };
  files: {
    toCreate: DiffItem<FileInfo & { bucketId: string }>[];
    toUpdate: DiffItem<FileInfo & { bucketId: string }>[];  // Different size/signature
    unchanged: DiffItem<FileInfo & { bucketId: string }>[];
  };
}

export type ConflictResolution = 'skip' | 'overwrite';

export interface SyncProgress {
  phase: 'databases' | 'collections' | 'attributes' | 'indexes' | 'documents' | 'buckets' | 'files';
  current: number;
  total: number;
  currentItem: string;
}

export type ProgressCallback = (progress: SyncProgress) => void;

export interface ConflictHandler {
  handleDocumentConflict: (item: DiffItem<DocumentInfo>) => Promise<ConflictResolution>;
  handleFileConflict: (item: DiffItem<FileInfo & { bucketId: string }>) => Promise<ConflictResolution>;
}
