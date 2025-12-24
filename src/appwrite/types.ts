// Common types for Appwrite data structures

export interface DatabaseInfo {
  $id: string;
  name: string;
  $createdAt: string;
  $updatedAt: string;
}

export interface CollectionInfo {
  $id: string;
  $databaseId: string;
  name: string;
  enabled: boolean;
  documentSecurity: boolean;
  $createdAt: string;
  $updatedAt: string;
  $permissions: string[];
}

export interface AttributeInfo {
  key: string;
  type: string;
  status: string;
  required: boolean;
  array: boolean;
  size?: number;
  default?: unknown;
  min?: number;
  max?: number;
  format?: string;
  elements?: string[];
  relatedCollection?: string;
  relationType?: string;
  twoWay?: boolean;
  twoWayKey?: string;
  onDelete?: string;
  side?: string;
}

export interface DocumentInfo {
  $id: string;
  $collectionId: string;
  $databaseId: string;
  $createdAt: string;
  $updatedAt: string;
  $permissions: string[];
  [key: string]: unknown;
}

export interface BucketInfo {
  $id: string;
  name: string;
  enabled: boolean;
  maximumFileSize: number;
  allowedFileExtensions: string[];
  compression: string;
  encryption: boolean;
  antivirus: boolean;
  fileSecurity: boolean;
  $createdAt: string;
  $updatedAt: string;
  $permissions: string[];
}

export interface FileInfo {
  $id: string;
  bucketId: string;
  name: string;
  signature: string;
  mimeType: string;
  sizeOriginal: number;
  chunksTotal: number;
  chunksUploaded: number;
  $createdAt: string;
  $updatedAt: string;
  $permissions: string[];
}

export interface IndexInfo {
  key: string;
  type: string;
  status: string;
  attributes: string[];
  orders?: string[];
}

// System fields to ignore when comparing documents
export const SYSTEM_FIELDS = [
  '$id',
  '$collectionId',
  '$databaseId',
  '$createdAt',
  '$updatedAt',
  '$permissions',
] as const;

// Extract only data fields from a document (excluding system fields)
export function extractDataFields(doc: DocumentInfo): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (!SYSTEM_FIELDS.includes(key as typeof SYSTEM_FIELDS[number])) {
      data[key] = value;
    }
  }
  return data;
}

// Compare two documents by their data fields only (ignoring system fields except $id)
export function documentsMatch(doc1: DocumentInfo, doc2: DocumentInfo): boolean {
  const data1 = extractDataFields(doc1);
  const data2 = extractDataFields(doc2);
  return JSON.stringify(data1) === JSON.stringify(data2);
}
