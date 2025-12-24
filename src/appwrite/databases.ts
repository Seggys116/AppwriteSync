import { Query, RelationshipType, IndexType, RelationMutate } from 'node-appwrite';
import { AppwriteClients } from './client.js';
import { DatabaseInfo, CollectionInfo, AttributeInfo, DocumentInfo, IndexInfo } from './types.js';

const BATCH_SIZE = 100;

export async function listDatabases(clients: AppwriteClients): Promise<DatabaseInfo[]> {
  const databases: DatabaseInfo[] = [];
  let cursor: string | undefined;

  while (true) {
    const queries = [Query.limit(BATCH_SIZE)];
    if (cursor) queries.push(Query.cursorAfter(cursor));

    const response = await clients.databases.list(queries);
    databases.push(...(response.databases as unknown as DatabaseInfo[]));

    if (response.databases.length < BATCH_SIZE) break;
    cursor = response.databases[response.databases.length - 1].$id;
  }

  return databases;
}

export async function listCollections(clients: AppwriteClients, databaseId: string): Promise<CollectionInfo[]> {
  const collections: CollectionInfo[] = [];
  let cursor: string | undefined;

  while (true) {
    const queries = [Query.limit(BATCH_SIZE)];
    if (cursor) queries.push(Query.cursorAfter(cursor));

    const response = await clients.databases.listCollections(databaseId, queries);
    collections.push(...(response.collections as unknown as CollectionInfo[]));

    if (response.collections.length < BATCH_SIZE) break;
    cursor = response.collections[response.collections.length - 1].$id;
  }

  return collections;
}

export async function listAttributes(clients: AppwriteClients, databaseId: string, collectionId: string): Promise<AttributeInfo[]> {
  const response = await clients.databases.listAttributes(databaseId, collectionId);
  return response.attributes as unknown as AttributeInfo[];
}

export async function listIndexes(clients: AppwriteClients, databaseId: string, collectionId: string): Promise<IndexInfo[]> {
  const response = await clients.databases.listIndexes(databaseId, collectionId);
  return response.indexes as unknown as IndexInfo[];
}

export async function listDocuments(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  onProgress?: (count: number) => void
): Promise<DocumentInfo[]> {
  const documents: DocumentInfo[] = [];
  let cursor: string | undefined;

  while (true) {
    const queries = [Query.limit(BATCH_SIZE)];
    if (cursor) queries.push(Query.cursorAfter(cursor));

    const response = await clients.databases.listDocuments(databaseId, collectionId, queries);
    documents.push(...(response.documents as unknown as DocumentInfo[]));
    onProgress?.(documents.length);

    if (response.documents.length < BATCH_SIZE) break;
    cursor = response.documents[response.documents.length - 1].$id;
  }

  return documents;
}

export async function getDocumentCount(clients: AppwriteClients, databaseId: string, collectionId: string): Promise<number> {
  const response = await clients.databases.listDocuments(databaseId, collectionId, [Query.limit(1)]);
  return response.total;
}

export async function createDatabase(clients: AppwriteClients, id: string, name: string): Promise<void> {
  await clients.databases.create(id, name);
}

export async function createCollection(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  name: string,
  permissions: string[],
  documentSecurity: boolean
): Promise<void> {
  await clients.databases.createCollection(
    databaseId,
    collectionId,
    name,
    permissions,
    documentSecurity
  );
}

// Map old Appwrite attribute types to new ones
const ATTRIBUTE_TYPE_MAP: Record<string, string> = {
  'double': 'float',  // v17 'double' -> v21+ 'float'
};

export async function createAttribute(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  attribute: AttributeInfo
): Promise<void> {
  const { key, required, array } = attribute;
  // Map old types to new types if needed
  const type = ATTRIBUTE_TYPE_MAP[attribute.type] || attribute.type;

  switch (type) {
    case 'string':
      await clients.databases.createStringAttribute(
        databaseId,
        collectionId,
        key,
        attribute.size || 255,
        required,
        attribute.default as string | undefined,
        array
      );
      break;
    case 'integer':
      await clients.databases.createIntegerAttribute(
        databaseId,
        collectionId,
        key,
        required,
        attribute.min,
        attribute.max,
        attribute.default as number | undefined,
        array
      );
      break;
    case 'float':
    case 'double':  // Handle double as float (for backwards compatibility)
      await clients.databases.createFloatAttribute(
        databaseId,
        collectionId,
        key,
        required,
        attribute.min,
        attribute.max,
        attribute.default as number | undefined,
        array
      );
      break;
    case 'boolean':
      await clients.databases.createBooleanAttribute(
        databaseId,
        collectionId,
        key,
        required,
        attribute.default as boolean | undefined,
        array
      );
      break;
    case 'datetime':
      await clients.databases.createDatetimeAttribute(
        databaseId,
        collectionId,
        key,
        required,
        attribute.default as string | undefined,
        array
      );
      break;
    case 'email':
      await clients.databases.createEmailAttribute(
        databaseId,
        collectionId,
        key,
        required,
        attribute.default as string | undefined,
        array
      );
      break;
    case 'url':
      await clients.databases.createUrlAttribute(
        databaseId,
        collectionId,
        key,
        required,
        attribute.default as string | undefined,
        array
      );
      break;
    case 'ip':
      await clients.databases.createIpAttribute(
        databaseId,
        collectionId,
        key,
        required,
        attribute.default as string | undefined,
        array
      );
      break;
    case 'enum':
      await clients.databases.createEnumAttribute(
        databaseId,
        collectionId,
        key,
        attribute.elements || [],
        required,
        attribute.default as string | undefined,
        array
      );
      break;
    case 'relationship':
      await clients.databases.createRelationshipAttribute(
        databaseId,
        collectionId,
        attribute.relatedCollection!,
        attribute.relationType as unknown as RelationshipType,
        attribute.twoWay,
        key,
        attribute.twoWayKey,
        attribute.onDelete as unknown as RelationMutate
      );
      break;
    default:
      throw new Error(`Unsupported attribute type: ${type}. Original type from source: ${attribute.type}`);
  }
}

export async function waitForAttribute(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  key: string,
  maxWaitMs: number = 30000
): Promise<boolean> {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const attributes = await listAttributes(clients, databaseId, collectionId);
    const attr = attributes.find(a => a.key === key);

    if (attr?.status === 'available') return true;
    if (attr?.status === 'failed') return false;

    await new Promise(resolve => setTimeout(resolve, 500));
  }

  return false;
}

export async function createIndex(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  index: IndexInfo
): Promise<void> {
  await (clients.databases as any).createIndex(
    databaseId,
    collectionId,
    index.key,
    index.type,
    index.attributes,
    index.orders
  );
}

export async function waitForIndex(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  key: string,
  maxWaitMs: number = 30000
): Promise<boolean> {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const indexes = await listIndexes(clients, databaseId, collectionId);
    const idx = indexes.find(i => i.key === key);

    if (idx?.status === 'available') return true;
    if (idx?.status === 'failed') return false;

    await new Promise(resolve => setTimeout(resolve, 500));
  }

  return false;
}

export async function createDocument(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  documentId: string,
  data: Record<string, unknown>,
  permissions: string[]
): Promise<void> {
  await (clients.databases as any).createDocument(
    databaseId,
    collectionId,
    documentId,
    data,
    permissions
  );
}

export async function updateDocument(
  clients: AppwriteClients,
  databaseId: string,
  collectionId: string,
  documentId: string,
  data: Record<string, unknown>
): Promise<void> {
  await (clients.databases as any).updateDocument(
    databaseId,
    collectionId,
    documentId,
    data
  );
}
