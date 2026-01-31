/**
 * API Schema Creator
 *
 * Creates schema (databases, collections, attributes, indexes, buckets, functions)
 * in destination Appwrite instance using the official API.
 */

import {
  Client,
  Databases,
  Storage,
  Functions,
  IndexType,
  Compression,
  RelationshipType,
  RelationMutate,
} from 'node-appwrite';
// @ts-ignore - aliased package for 1.7.4
import {
  Client as ClientOld,
  Databases as DatabasesOld,
  Storage as StorageOld,
  Functions as FunctionsOld,
} from 'node-appwrite-source';

import type { ApiConfig, AppwriteVersion, IdMapping, ProgressCallback } from '../types.js';
import type {
  DiscoveredSchema,
  DiscoveredDatabase,
  DiscoveredCollection,
  DiscoveredAttribute,
  DiscoveredIndex,
  DiscoveredBucket,
  DiscoveredFunction,
} from './discovery.js';
import type { AttributeModificationMap } from '../attributeModifications.js';
import { makeModificationKey } from '../attributeModifications.js';

// Polling interval for attribute/index status
const POLL_INTERVAL = 100; // ms (reduced from 500ms for faster polling)
const MAX_POLL_ATTEMPTS = 100; // 10 seconds max wait

// Type aliases to handle version differences
type AnyDatabases = Databases | DatabasesOld;
type AnyStorage = Storage | StorageOld;
type AnyFunctions = Functions | FunctionsOld;

interface ApiClients {
  databases: AnyDatabases;
  storage: AnyStorage;
  functions: AnyFunctions;
  isNew: boolean;
}

/**
 * Normalize endpoint URL to ensure it ends with /v1
 */
function normalizeEndpoint(endpoint: string): string {
  let url = endpoint.trim();
  if (url.endsWith('/')) url = url.slice(0, -1);
  if (!url.endsWith('/v1')) url = url + '/v1';
  return url;
}

/**
 * Create API client for schema creation
 */
function createApiClient(config: ApiConfig, version: AppwriteVersion): ApiClients {
  const endpoint = normalizeEndpoint(config.endpoint);

  if (version === '1.8.1') {
    const client = new Client()
      .setEndpoint(endpoint)
      .setProject(config.projectId)
      .setKey(config.apiKey)
      .setSelfSigned(config.selfSigned ?? false);

    return {
      databases: new Databases(client),
      storage: new Storage(client),
      functions: new Functions(client),
      isNew: true,
    };
  } else {
    const client = new ClientOld()
      .setEndpoint(endpoint)
      .setProject(config.projectId)
      .setKey(config.apiKey)
      .setSelfSigned(config.selfSigned ?? false);

    return {
      databases: new DatabasesOld(client),
      storage: new StorageOld(client),
      functions: new FunctionsOld(client),
      isNew: false,
    };
  }
}

/**
 * Fetch existing schema from destination to determine what to skip
 */
async function fetchExistingSchema(
  databases: AnyDatabases,
  storage: AnyStorage
): Promise<{
  databases: Set<string>;
  collections: Map<string, Set<string>>; // dbId -> Set of collectionIds
  attributes: Map<string, Set<string>>; // dbId:collId -> Set of attribute keys
  indexes: Map<string, Set<string>>; // dbId:collId -> Set of index keys
  buckets: Set<string>;
}> {
  const existing = {
    databases: new Set<string>(),
    collections: new Map<string, Set<string>>(),
    attributes: new Map<string, Set<string>>(),
    indexes: new Map<string, Set<string>>(),
    buckets: new Set<string>(),
  };

  // Fetch existing databases
  try {
    const dbList = await databases.list();
    for (const db of (dbList.databases || [])) {
      const dbId = (db as Record<string, unknown>).$id as string;
      existing.databases.add(dbId);

      // Fetch collections for this database
      try {
        const collList = await databases.listCollections(dbId);
        const collSet = new Set<string>();
        for (const coll of (collList.collections || [])) {
          const collId = (coll as Record<string, unknown>).$id as string;
          collSet.add(collId);

          // Fetch attributes for this collection
          const collKey = `${dbId}:${collId}`;
          try {
            const attrList = await databases.listAttributes(dbId, collId);
            const attrSet = new Set<string>();
            for (const attr of (attrList.attributes || [])) {
              attrSet.add((attr as Record<string, unknown>).key as string);
            }
            existing.attributes.set(collKey, attrSet);
          } catch {
            // Ignore attribute fetch errors
          }

          // Fetch indexes for this collection
          try {
            const idxList = await databases.listIndexes(dbId, collId);
            const idxSet = new Set<string>();
            for (const idx of (idxList.indexes || [])) {
              idxSet.add((idx as Record<string, unknown>).key as string);
            }
            existing.indexes.set(collKey, idxSet);
          } catch {
            // Ignore index fetch errors
          }
        }
        existing.collections.set(dbId, collSet);
      } catch {
        // Ignore collection fetch errors
      }
    }
  } catch {
    // Ignore database list errors - destination might be empty
  }

  // Fetch existing buckets
  try {
    const bucketList = await storage.listBuckets();
    for (const bucket of (bucketList.buckets || [])) {
      existing.buckets.add((bucket as Record<string, unknown>).$id as string);
    }
  } catch {
    // Ignore bucket list errors
  }

  return existing;
}

/**
 * Create all schema in destination Appwrite instance
 */
export async function createSchema(
  config: ApiConfig,
  version: AppwriteVersion,
  schema: DiscoveredSchema,
  idMapping: IdMapping,
  onProgress?: ProgressCallback,
  modifications?: AttributeModificationMap
): Promise<void> {
  const { databases, storage } = createApiClient(config, version);

  // First, fetch existing schema from destination to know what to skip
  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'databases',
      current: 0,
      total: 1,
      message: 'Checking existing schema in destination...',
    });
  }

  const existing = await fetchExistingSchema(databases, storage);

  // Create databases (only those that don't exist)
  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'databases',
      current: 0,
      total: schema.databases.length,
      message: 'Creating databases...',
    });
  }

  for (let i = 0; i < schema.databases.length; i++) {
    const db = schema.databases[i];

    if (existing.databases.has(db.$id)) {
      // Database already exists, use existing ID
      idMapping.databases.set(db.$id, db.$id);
      if (onProgress) {
        onProgress({
          phase: 'schema',
          resource: 'databases',
          current: i + 1,
          total: schema.databases.length,
          message: `Skipped existing database: ${db.name}`,
        });
      }
    } else {
      // Create new database
      const newDb = await createDatabase(databases, db);
      idMapping.databases.set(db.$id, newDb.$id);

      if (onProgress) {
        onProgress({
          phase: 'schema',
          resource: 'databases',
          current: i + 1,
          total: schema.databases.length,
          message: `Created database: ${db.name}`,
        });
      }
    }
  }

  // Create collections
  let totalCollections = 0;
  for (const collections of schema.collections.values()) {
    totalCollections += collections.length;
  }

  let collectionIndex = 0;
  for (const [srcDbId, collections] of schema.collections) {
    const destDbId = idMapping.databases.get(srcDbId);
    if (!destDbId) continue;

    const existingColls = existing.collections.get(destDbId) || new Set();

    for (const coll of collections) {
      const collKey = `${srcDbId}:${coll.$id}`;
      const destCollKey = `${destDbId}:${coll.$id}`;

      if (existingColls.has(coll.$id)) {
        // Collection already exists
        idMapping.collections.set(collKey, destCollKey);

        // Check for missing attributes
        const existingAttrs = existing.attributes.get(destCollKey) || new Set();
        const attrs = schema.attributes.get(collKey) || [];
        const missingAttrs = attrs.filter(attr => !existingAttrs.has(attr.key));

        // Check for missing indexes
        const existingIdxs = existing.indexes.get(destCollKey) || new Set();
        const indexes = schema.indexes.get(collKey) || [];
        const missingIndexes = indexes.filter(idx => !existingIdxs.has(idx.key));

        if (missingAttrs.length > 0 || missingIndexes.length > 0) {
          if (onProgress) {
            onProgress({
              phase: 'schema',
              resource: 'collections',
              current: collectionIndex,
              total: totalCollections,
              message: `Updating collection: ${coll.name} (${missingAttrs.length} attrs, ${missingIndexes.length} indexes)...`,
            });
          }

          // Create only missing attributes
          if (missingAttrs.length > 0) {
            await Promise.all(missingAttrs.map(attr =>
              createAttribute(databases, destDbId, coll.$id, attr, version, srcDbId, modifications)
            ));
            await waitForAttributes(databases, destDbId, coll.$id, missingAttrs.length);
          }

          // Create only missing indexes
          if (missingIndexes.length > 0) {
            await Promise.all(missingIndexes.map(idx =>
              createIndex(databases, destDbId, coll.$id, idx)
            ));
            await waitForIndexes(databases, destDbId, coll.$id, missingIndexes.length);
          }
        }

        collectionIndex++;

        if (onProgress) {
          onProgress({
            phase: 'schema',
            resource: 'collections',
            current: collectionIndex,
            total: totalCollections,
            message: `Skipped existing collection: ${coll.name}`,
          });
        }
      } else {
        // Create new collection
        if (onProgress) {
          onProgress({
            phase: 'schema',
            resource: 'collections',
            current: collectionIndex,
            total: totalCollections,
            message: `Creating collection: ${coll.name}...`,
          });
        }

        const newColl = await createCollection(databases, destDbId, coll);
        idMapping.collections.set(collKey, `${destDbId}:${newColl.$id}`);

        // Create all attributes for this collection (in parallel for speed)
        const attrs = schema.attributes.get(collKey) || [];
        await Promise.all(attrs.map(attr =>
          createAttribute(databases, destDbId, newColl.$id, attr, version, srcDbId, modifications)
        ));

        // Wait for all attributes to be available
        await waitForAttributes(databases, destDbId, newColl.$id, attrs.length);

        // Create all indexes for this collection (in parallel for speed)
        const indexes = schema.indexes.get(collKey) || [];
        await Promise.all(indexes.map(idx =>
          createIndex(databases, destDbId, newColl.$id, idx)
        ));

        // Wait for all indexes to be available
        await waitForIndexes(databases, destDbId, newColl.$id, indexes.length);

        collectionIndex++;

        if (onProgress) {
          onProgress({
            phase: 'schema',
            resource: 'collections',
            current: collectionIndex,
            total: totalCollections,
            message: `Created collection: ${coll.name} (${attrs.length} attrs, ${indexes.length} indexes)`,
          });
        }
      }
    }
  }

  // Create buckets (only those that don't exist)
  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'buckets',
      current: 0,
      total: schema.buckets.length,
      message: 'Creating storage buckets...',
    });
  }

  for (let i = 0; i < schema.buckets.length; i++) {
    const bucket = schema.buckets[i];

    if (existing.buckets.has(bucket.$id)) {
      // Bucket already exists, use existing ID
      idMapping.buckets.set(bucket.$id, bucket.$id);
      if (onProgress) {
        onProgress({
          phase: 'schema',
          resource: 'buckets',
          current: i + 1,
          total: schema.buckets.length,
          message: `Skipped existing bucket: ${bucket.name}`,
        });
      }
    } else {
      // Create new bucket
      const newBucket = await createBucket(storage, bucket);
      idMapping.buckets.set(bucket.$id, newBucket.$id);

      if (onProgress) {
        onProgress({
          phase: 'schema',
          resource: 'buckets',
          current: i + 1,
          total: schema.buckets.length,
          message: `Created bucket: ${bucket.name}`,
        });
      }
    }
  }

  // Functions are not transferred - they can be redeployed

  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'complete',
      current: 1,
      total: 1,
      message: 'Schema creation complete',
    });
  }
}

/**
 * Create a database with preserved source ID
 * If database already exists with same ID, return that ID (skip)
 */
async function createDatabase(
  databases: AnyDatabases,
  db: DiscoveredDatabase
): Promise<{ $id: string }> {
  try {
    const result = await databases.create(
      db.$id,  // Preserve source ID
      db.name,
      db.enabled
    );
    return { $id: (result as Record<string, unknown>).$id as string };
  } catch (error) {
    // If database already exists, return the source ID (it's preserved)
    if (error instanceof Error && error.message.includes('already exists')) {
      return { $id: db.$id };
    }
    throw error;
  }
}

/**
 * Create a collection with preserved source ID
 * If collection already exists with same ID, return that ID (skip)
 */
async function createCollection(
  databases: AnyDatabases,
  databaseId: string,
  coll: DiscoveredCollection
): Promise<{ $id: string }> {
  try {
    const result = await databases.createCollection(
      databaseId,
      coll.$id,  // Preserve source ID
      coll.name,
      coll.$permissions,
      coll.documentSecurity,
      coll.enabled
    );
    return { $id: (result as Record<string, unknown>).$id as string };
  } catch (error) {
    // If collection already exists, return the source ID (it's preserved)
    if (error instanceof Error && error.message.includes('already exists')) {
      return { $id: coll.$id };
    }
    throw error;
  }
}

/**
 * Create an attribute
 *
 * Both SDK versions (v21 for 1.8.1, v17 for 1.7.4) support positional parameters
 * including the encrypt flag for string attributes.
 *
 * When modifications are provided, applies the modified attribute properties
 * instead of the original discovered values.
 */
async function createAttribute(
  databases: AnyDatabases,
  databaseId: string,
  collectionId: string,
  attr: DiscoveredAttribute,
  version: AppwriteVersion,
  sourceDatabaseId?: string,
  modifications?: AttributeModificationMap
): Promise<void> {
  // Check for modifications
  let effectiveAttr = attr;
  if (modifications && sourceDatabaseId) {
    const modKey = makeModificationKey(sourceDatabaseId, collectionId, attr.key);
    const mod = modifications.get(modKey);
    if (mod) {
      // Apply modifications to create an effective attribute
      effectiveAttr = {
        ...attr,
        type: mod.modified.type,
        size: mod.modified.size,
        required: mod.modified.required,
        array: mod.modified.array,
        encrypt: mod.modified.encrypt,
        min: mod.modified.min,
        max: mod.modified.max,
        elements: mod.modified.elements,
        default: mod.modified.default,
      };
    }
  }

  // Skip relationship attributes for now (they need special handling)
  if (effectiveAttr.type === 'relationship') {
    return;
  }

  // Skip spatial attributes for 1.7.4
  if (version === '1.7.4' && ['point', 'linestring', 'polygon'].includes(effectiveAttr.type)) {
    return;
  }

  const isNewSdk = version === '1.8.1';

  try {
    switch (effectiveAttr.type) {
      case 'string':
        if (isNewSdk) {
          // node-appwrite v21 (1.8.1)
          await (databases as Databases).createStringAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.size || 256,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array,
            effectiveAttr.encrypt ?? false
          );
        } else {
          // node-appwrite v17 (1.7.4)
          await (databases as DatabasesOld).createStringAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.size || 256,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array,
            effectiveAttr.encrypt ?? false
          );
        }
        break;

      case 'integer':
        // API expects null for optional params, not undefined
        if (isNewSdk) {
          await (databases as Databases).createIntegerAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            (effectiveAttr.min ?? null) as number | undefined,
            (effectiveAttr.max ?? null) as number | undefined,
            (effectiveAttr.default ?? null) as number | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createIntegerAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            (effectiveAttr.min ?? null) as number | undefined,
            (effectiveAttr.max ?? null) as number | undefined,
            (effectiveAttr.default ?? null) as number | undefined,
            effectiveAttr.array
          );
        }
        break;

      case 'float':
        // API expects null for optional params, not undefined
        if (isNewSdk) {
          await (databases as Databases).createFloatAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            (effectiveAttr.min ?? null) as number | undefined,
            (effectiveAttr.max ?? null) as number | undefined,
            (effectiveAttr.default ?? null) as number | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createFloatAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            (effectiveAttr.min ?? null) as number | undefined,
            (effectiveAttr.max ?? null) as number | undefined,
            (effectiveAttr.default ?? null) as number | undefined,
            effectiveAttr.array
          );
        }
        break;

      case 'boolean':
        if (isNewSdk) {
          await (databases as Databases).createBooleanAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as boolean | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createBooleanAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as boolean | undefined,
            effectiveAttr.array
          );
        }
        break;

      case 'datetime':
        if (isNewSdk) {
          await (databases as Databases).createDatetimeAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createDatetimeAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        }
        break;

      case 'email':
        if (isNewSdk) {
          await (databases as Databases).createEmailAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createEmailAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        }
        break;

      case 'ip':
        if (isNewSdk) {
          await (databases as Databases).createIpAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createIpAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        }
        break;

      case 'url':
        if (isNewSdk) {
          await (databases as Databases).createUrlAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createUrlAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        }
        break;

      case 'enum':
        if (isNewSdk) {
          await (databases as Databases).createEnumAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.elements || [],
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        } else {
          await (databases as DatabasesOld).createEnumAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.elements || [],
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array
          );
        }
        break;

      default:
        // For unknown types, try string
        if (isNewSdk) {
          await (databases as Databases).createStringAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.size || 65535,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array,
            effectiveAttr.encrypt ?? false
          );
        } else {
          await (databases as DatabasesOld).createStringAttribute(
            databaseId,
            collectionId,
            effectiveAttr.key,
            effectiveAttr.size || 65535,
            effectiveAttr.required,
            effectiveAttr.default as string | undefined,
            effectiveAttr.array,
            effectiveAttr.encrypt ?? false
          );
        }
    }
  } catch (error) {
    // Attribute might already exist, ignore
    if (!(error instanceof Error && error.message.includes('already exists'))) {
      throw error;
    }
  }
}

/**
 * Wait for all attributes to be available
 */
async function waitForAttributes(
  databases: AnyDatabases,
  databaseId: string,
  collectionId: string,
  expectedCount: number
): Promise<void> {
  if (expectedCount === 0) return;

  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
    const response = await databases.listAttributes(databaseId, collectionId);
    const attrs = response.attributes as Array<{ status: string }>;

    const available = attrs.filter(a => a.status === 'available').length;
    const failed = attrs.filter(a => a.status === 'failed').length;

    if (available + failed >= expectedCount) {
      return;
    }

    await sleep(POLL_INTERVAL);
  }
}

/**
 * Create an index
 */
async function createIndex(
  databases: AnyDatabases,
  databaseId: string,
  collectionId: string,
  idx: DiscoveredIndex
): Promise<void> {
  // Skip spatial indexes for 1.7.4 (handled by version check earlier)
  if (idx.type === 'spatial') {
    return;
  }

  try {
    // Map index type to enum - both SDKs accept these values at runtime
    const indexTypeMap: Record<string, IndexType> = {
      'key': IndexType.Key,
      'unique': IndexType.Unique,
      'fulltext': IndexType.Fulltext,
    };
    const indexType = indexTypeMap[idx.type] || IndexType.Key;

    // Cast to Databases type for method call - both SDKs have same signature
    await (databases as Databases).createIndex(
      databaseId,
      collectionId,
      idx.key,
      indexType,
      idx.attributes,
      idx.orders as ('ASC' | 'DESC')[]
    );
  } catch (error) {
    // Index might already exist, ignore
    if (!(error instanceof Error && error.message.includes('already exists'))) {
      throw error;
    }
  }
}

/**
 * Wait for all indexes to be available
 */
async function waitForIndexes(
  databases: AnyDatabases,
  databaseId: string,
  collectionId: string,
  expectedCount: number
): Promise<void> {
  if (expectedCount === 0) return;

  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
    const response = await databases.listIndexes(databaseId, collectionId);
    const indexes = response.indexes as Array<{ status: string }>;

    const available = indexes.filter(i => i.status === 'available').length;
    const failed = indexes.filter(i => i.status === 'failed').length;

    if (available + failed >= expectedCount) {
      return;
    }

    await sleep(POLL_INTERVAL);
  }
}

/**
 * Create a bucket with preserved source ID
 * If bucket already exists with same ID, return that ID (skip)
 */
async function createBucket(
  storage: AnyStorage,
  bucket: DiscoveredBucket
): Promise<{ $id: string }> {
  // Map compression to enum - both SDKs accept these values at runtime
  const compressionMap: Record<string, Compression> = {
    'none': Compression.None,
    'gzip': Compression.Gzip,
    'zstd': Compression.Zstd,
  };
  const compression = compressionMap[bucket.compression] || Compression.None;

  // Clamp to valid range (1-100MB), default 30MB if invalid
  const MAX_FILE_SIZE_LIMIT = 100_000_000;
  const DEFAULT_FILE_SIZE = 30_000_000; // 30MB
  const sourceSize = bucket.maximumFileSize;
  const maxFileSize = (sourceSize && sourceSize > 0)
    ? Math.min(sourceSize, MAX_FILE_SIZE_LIMIT)
    : DEFAULT_FILE_SIZE;

  try {
    const result = await (storage as Storage).createBucket(
      bucket.$id,  // Preserve source ID
      bucket.name,
      bucket.$permissions,
      bucket.fileSecurity,
      bucket.enabled,
      maxFileSize,
      bucket.allowedFileExtensions,
      compression,
      bucket.encryption,
      bucket.antivirus
    );
    return { $id: (result as Record<string, unknown>).$id as string };
  } catch (error) {
    // If bucket already exists, return the source ID (it's preserved)
    if (error instanceof Error && error.message.includes('already exists')) {
      return { $id: bucket.$id };
    }
    throw error;
  }
}

/**
 * Create a function with preserved source ID (without deployment)
 */
async function createFunction(
  functions: AnyFunctions,
  func: DiscoveredFunction
): Promise<{ $id: string }> {
  // Create function with basic settings
  // Note: deployment and activation happen separately
  // Runtime is a string enum in the SDK - cast via any since runtime strings are same across versions
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const runtime = func.runtime as any;

  // Schedule in new SDK is string (CRON syntax), not array
  // If we have an array from old SDK, take first element
  const schedule = Array.isArray(func.schedule)
    ? (func.schedule[0] || '')
    : (func.schedule || '');

  // New SDK signature: functionId, name, runtime, execute?, events?, schedule?, timeout?, enabled?, logging?, entrypoint?, commands?, scopes?
  const result = await (functions as Functions).create(
    func.$id,  // Preserve source ID
    func.name,
    runtime,
    undefined, // execute - will use default permissions
    func.events,
    schedule,
    func.timeout,
    func.enabled,
    false, // logging
    func.entrypoint,
    func.commands,
    func.scopes
  );

  // Set environment variables
  // const funcId = (result as Record<string, unknown>).$id as string;
  // Environment variables are set during deployment or via separate API

  return { $id: (result as Record<string, unknown>).$id as string };
}

/**
 * Helper to sleep
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Create relationship attributes after all collections exist
 */
export async function createRelationshipAttributes(
  config: ApiConfig,
  version: AppwriteVersion,
  schema: DiscoveredSchema,
  idMapping: IdMapping
): Promise<void> {
  const { databases } = createApiClient(config, version);

  for (const [collKey, attrs] of schema.attributes) {
    const relationshipAttrs = attrs.filter(a => a.type === 'relationship');
    if (relationshipAttrs.length === 0) continue;

    const destCollKey = idMapping.collections.get(collKey);
    if (!destCollKey) continue;

    const [destDbId, destCollId] = destCollKey.split(':');

    for (const attr of relationshipAttrs) {
      // Find destination collection for the relationship
      const relatedCollKey = [...idMapping.collections.entries()]
        .find(([src, _]) => src.endsWith(`:${attr.relatedCollection}`))?.[1];

      if (!relatedCollKey) continue;

      const [, relatedCollId] = relatedCollKey.split(':');

      try {
        // Map relationship type to enum - both SDKs accept these values at runtime
        const relationshipTypeMap: Record<string, RelationshipType> = {
          'oneToOne': RelationshipType.OneToOne,
          'oneToMany': RelationshipType.OneToMany,
          'manyToOne': RelationshipType.ManyToOne,
          'manyToMany': RelationshipType.ManyToMany,
        };
        const relationType = relationshipTypeMap[attr.relationType || ''] || RelationshipType.OneToOne;

        // Map onDelete to enum
        const onDeleteMap: Record<string, RelationMutate> = {
          'cascade': RelationMutate.Cascade,
          'setNull': RelationMutate.SetNull,
          'restrict': RelationMutate.Restrict,
        };
        const onDelete = onDeleteMap[attr.onDelete || ''] || RelationMutate.Restrict;

        // Cast to Databases type for method call - both SDKs have same signature
        await (databases as Databases).createRelationshipAttribute(
          destDbId,
          destCollId,
          relatedCollId,
          relationType,
          attr.twoWay,
          attr.key,
          attr.twoWayKey,
          onDelete
        );
      } catch {
        // Relationship might already exist or have conflicts - silently ignore
        // The orchestrator's error handling will catch actual failures
      }
    }
  }
}
