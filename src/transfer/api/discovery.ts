/**
 * API Schema Discovery
 *
 * Discovers schema (databases, collections, attributes, indexes, buckets, functions)
 * from source Appwrite instance using the official API.
 */

import { Client, Databases, Storage, Functions, Query } from 'node-appwrite';
// @ts-ignore - aliased package for 1.7.4
import {
  Client as ClientOld,
  Databases as DatabasesOld,
  Storage as StorageOld,
  Functions as FunctionsOld,
  Query as QueryOld
} from 'node-appwrite-source';

import type { ApiConfig, AppwriteVersion, ProgressCallback } from '../types.js';

/**
 * Schema discovery result types
 */
export interface DiscoveredDatabase {
  $id: string;
  name: string;
  enabled: boolean;
  $createdAt: string;
  $updatedAt: string;
}

export interface DiscoveredCollection {
  $id: string;
  databaseId: string;
  name: string;
  enabled: boolean;
  documentSecurity: boolean;
  $permissions: string[];
  $createdAt: string;
  $updatedAt: string;
}

export interface DiscoveredAttribute {
  key: string;
  type: string;
  status: string;
  error: string;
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
  encrypt?: boolean;
}

export interface DiscoveredIndex {
  key: string;
  type: string;
  status: string;
  error: string;
  attributes: string[];
  orders: string[];
  lengths: number[];
}

export interface DiscoveredBucket {
  $id: string;
  name: string;
  enabled: boolean;
  maximumFileSize: number;
  allowedFileExtensions: string[];
  compression: string;
  encryption: boolean;
  antivirus: boolean;
  fileSecurity: boolean;
  $permissions: string[];
  $createdAt: string;
  $updatedAt: string;
}

export interface DiscoveredFunction {
  $id: string;
  name: string;
  enabled: boolean;
  runtime: string;
  entrypoint: string;
  commands: string;
  timeout: number;
  events: string[];
  schedule: string;
  scopes: string[];
  vars: Record<string, string>;
  $createdAt: string;
  $updatedAt: string;
}

export interface DiscoveredDeployment {
  $id: string;
  functionId: string;
  resourceType: string;
  entrypoint: string;
  size: number;
  buildId: string;
  activate: boolean;
  status: string;
  buildLogs: string;
  buildTime: number;
  $createdAt: string;
  $updatedAt: string;
}

export interface DiscoveredSchema {
  databases: DiscoveredDatabase[];
  collections: Map<string, DiscoveredCollection[]>; // databaseId -> collections
  attributes: Map<string, DiscoveredAttribute[]>;   // collectionKey -> attributes
  indexes: Map<string, DiscoveredIndex[]>;          // collectionKey -> indexes
  buckets: DiscoveredBucket[];
  functions: DiscoveredFunction[];
  deployments: Map<string, DiscoveredDeployment[]>; // functionId -> deployments
}

/**
 * Normalize endpoint URL to ensure it ends with /v1
 */
function normalizeEndpoint(endpoint: string): string {
  let url = endpoint.trim();
  // Remove trailing slash
  if (url.endsWith('/')) {
    url = url.slice(0, -1);
  }
  // Add /v1 if not present
  if (!url.endsWith('/v1')) {
    url = url + '/v1';
  }
  return url;
}

/**
 * Create API client for schema discovery
 */
function createApiClient(config: ApiConfig, version: AppwriteVersion) {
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
      query: Query,
      version,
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
      query: QueryOld,
      version,
    };
  }
}

/**
 * Discover all schema from source Appwrite instance
 */
export async function discoverSchema(
  config: ApiConfig,
  version: AppwriteVersion,
  onProgress?: ProgressCallback
): Promise<DiscoveredSchema> {
  // Disable TLS verification for self-signed certificates
  if (config.selfSigned) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }

  const { databases, storage, functions, query } = createApiClient(config, version);

  const schema: DiscoveredSchema = {
    databases: [],
    collections: new Map(),
    attributes: new Map(),
    indexes: new Map(),
    buckets: [],
    functions: [],
    deployments: new Map(),
  };

  // Discover databases
  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'databases',
      current: 0,
      total: 0,
      message: 'Discovering databases...',
    });
  }

  let dbList: DiscoveredDatabase[];
  try {
    dbList = await listAllDatabases(databases, query);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to list databases from API: ${msg}. Check your API endpoint, project ID, and API key permissions.`);
  }
  schema.databases = dbList;

  // Discover collections for each database
  let totalCollections = 0;
  for (const db of dbList) {
    if (onProgress) {
      onProgress({
        phase: 'schema',
        resource: 'collections',
        current: totalCollections,
        total: 0,
        message: `Discovering collections in ${db.name}...`,
      });
    }

    const collections = await listAllCollections(databases, query, db.$id);
    schema.collections.set(db.$id, collections);
    totalCollections += collections.length;

    // Discover attributes and indexes for each collection
    for (const coll of collections) {
      const collKey = `${db.$id}:${coll.$id}`;

      // Attributes
      const attrs = await listAllAttributes(databases, query, db.$id, coll.$id);
      schema.attributes.set(collKey, attrs);

      // Indexes
      const idxs = await listAllIndexes(databases, query, db.$id, coll.$id);
      schema.indexes.set(collKey, idxs);

      if (onProgress) {
        onProgress({
          phase: 'schema',
          resource: 'attributes',
          current: attrs.length,
          total: attrs.length,
          message: `Discovered ${coll.name}: ${attrs.length} attributes, ${idxs.length} indexes`,
        });
      }
    }
  }

  // Discover buckets
  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'buckets',
      current: 0,
      total: 0,
      message: 'Discovering storage buckets...',
    });
  }

  schema.buckets = await listAllBuckets(storage, query);

  // Discover functions
  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'functions',
      current: 0,
      total: 0,
      message: 'Discovering functions...',
    });
  }

  schema.functions = await listAllFunctions(functions, query);

  // Discover deployments for each function
  for (const func of schema.functions) {
    const deployments = await listAllDeployments(functions, query, func.$id);
    schema.deployments.set(func.$id, deployments);
  }

  if (onProgress) {
    onProgress({
      phase: 'schema',
      resource: 'complete',
      current: 1,
      total: 1,
      message: `Discovery complete: ${schema.databases.length} databases, ${totalCollections} collections, ${schema.buckets.length} buckets, ${schema.functions.length} functions`,
    });
  }

  return schema;
}

/**
 * List all databases with pagination
 */
async function listAllDatabases(
  databases: Databases | DatabasesOld,
  QueryClass: typeof Query | typeof QueryOld
): Promise<DiscoveredDatabase[]> {
  const all: DiscoveredDatabase[] = [];
  let cursor: string | undefined;
  const limit = 100;

  while (true) {
    const queries = cursor
      ? [QueryClass.cursorAfter(cursor), QueryClass.limit(limit)]
      : [QueryClass.limit(limit)];

    const response = await databases.list(queries);
    const items = response.databases as unknown[];

    for (const item of items) {
      const db = item as Record<string, unknown>;
      all.push({
        $id: db.$id as string,
        name: db.name as string,
        enabled: db.enabled as boolean,
        $createdAt: db.$createdAt as string,
        $updatedAt: db.$updatedAt as string,
      });
    }

    if (items.length < limit) break;
    cursor = (items[items.length - 1] as Record<string, unknown>).$id as string;
  }

  return all;
}

/**
 * List all collections in a database
 */
async function listAllCollections(
  databases: Databases | DatabasesOld,
  QueryClass: typeof Query | typeof QueryOld,
  databaseId: string
): Promise<DiscoveredCollection[]> {
  const all: DiscoveredCollection[] = [];
  let cursor: string | undefined;
  const limit = 100;

  while (true) {
    const queries = cursor
      ? [QueryClass.cursorAfter(cursor), QueryClass.limit(limit)]
      : [QueryClass.limit(limit)];

    const response = await databases.listCollections(databaseId, queries);
    const items = response.collections as unknown[];

    for (const item of items) {
      const coll = item as Record<string, unknown>;
      all.push({
        $id: coll.$id as string,
        databaseId,
        name: coll.name as string,
        enabled: coll.enabled as boolean,
        documentSecurity: coll.documentSecurity as boolean,
        $permissions: coll.$permissions as string[],
        $createdAt: coll.$createdAt as string,
        $updatedAt: coll.$updatedAt as string,
      });
    }

    if (items.length < limit) break;
    cursor = (items[items.length - 1] as Record<string, unknown>).$id as string;
  }

  return all;
}

/**
 * List all attributes in a collection
 */
async function listAllAttributes(
  databases: Databases | DatabasesOld,
  QueryClass: typeof Query | typeof QueryOld,
  databaseId: string,
  collectionId: string
): Promise<DiscoveredAttribute[]> {
  const all: DiscoveredAttribute[] = [];
  let cursor: string | undefined;
  const limit = 100;

  while (true) {
    const queries = cursor
      ? [QueryClass.cursorAfter(cursor), QueryClass.limit(limit)]
      : [QueryClass.limit(limit)];

    const response = await databases.listAttributes(databaseId, collectionId, queries);
    const items = response.attributes as unknown[];

    for (const item of items) {
      const attr = item as Record<string, unknown>;
      // Handle API returning strings/numbers/null and int64 sentinel values beyond JS safe range
      const parseNumericField = (val: unknown): number | undefined => {
        if (val === null || val === undefined) return undefined;

        let num: number;
        if (typeof val === 'number') {
          num = val;
        } else if (typeof val === 'string' && val !== '') {
          // int64 min/max sentinels
          if (val === '-9223372036854775808' || val === '9223372036854775807') {
            return undefined;
          }
          num = Number(val);
          if (isNaN(num)) return undefined;
        } else {
          return undefined;
        }

        if (!Number.isSafeInteger(num)) {
          return undefined;
        }

        return num;
      };

      all.push({
        key: attr.key as string,
        type: attr.type as string,
        status: attr.status as string,
        error: (attr.error as string) || '',
        required: attr.required as boolean,
        array: attr.array as boolean,
        size: parseNumericField(attr.size),
        default: attr.default,
        min: parseNumericField(attr.min),
        max: parseNumericField(attr.max),
        format: attr.format as string | undefined,
        elements: attr.elements as string[] | undefined,
        relatedCollection: attr.relatedCollection as string | undefined,
        relationType: attr.relationType as string | undefined,
        twoWay: attr.twoWay as boolean | undefined,
        twoWayKey: attr.twoWayKey as string | undefined,
        onDelete: attr.onDelete as string | undefined,
        side: attr.side as string | undefined,
        encrypt: attr.encrypt as boolean | undefined,
      });
    }

    if (items.length < limit) break;
    cursor = (items[items.length - 1] as Record<string, unknown>).key as string;
  }

  return all;
}

/**
 * List all indexes in a collection
 */
async function listAllIndexes(
  databases: Databases | DatabasesOld,
  QueryClass: typeof Query | typeof QueryOld,
  databaseId: string,
  collectionId: string
): Promise<DiscoveredIndex[]> {
  const all: DiscoveredIndex[] = [];
  let cursor: string | undefined;
  const limit = 100;

  while (true) {
    const queries = cursor
      ? [QueryClass.cursorAfter(cursor), QueryClass.limit(limit)]
      : [QueryClass.limit(limit)];

    const response = await databases.listIndexes(databaseId, collectionId, queries);
    const items = response.indexes as unknown[];

    for (const item of items) {
      const idx = item as Record<string, unknown>;
      all.push({
        key: idx.key as string,
        type: idx.type as string,
        status: idx.status as string,
        error: (idx.error as string) || '',
        attributes: idx.attributes as string[],
        orders: (idx.orders as string[]) || [],
        lengths: (idx.lengths as number[]) || [],
      });
    }

    if (items.length < limit) break;
    cursor = (items[items.length - 1] as Record<string, unknown>).key as string;
  }

  return all;
}

/**
 * List all buckets
 */
async function listAllBuckets(
  storage: Storage | StorageOld,
  QueryClass: typeof Query | typeof QueryOld
): Promise<DiscoveredBucket[]> {
  const all: DiscoveredBucket[] = [];
  let cursor: string | undefined;
  const limit = 100;

  while (true) {
    const queries = cursor
      ? [QueryClass.cursorAfter(cursor), QueryClass.limit(limit)]
      : [QueryClass.limit(limit)];

    const response = await storage.listBuckets(queries);
    const items = response.buckets as unknown[];

    for (const item of items) {
      const bucket = item as Record<string, unknown>;
      all.push({
        $id: bucket.$id as string,
        name: bucket.name as string,
        enabled: bucket.enabled as boolean,
        maximumFileSize: bucket.maximumFileSize as number,
        allowedFileExtensions: bucket.allowedFileExtensions as string[],
        compression: bucket.compression as string,
        encryption: bucket.encryption as boolean,
        antivirus: bucket.antivirus as boolean,
        fileSecurity: bucket.fileSecurity as boolean,
        $permissions: bucket.$permissions as string[],
        $createdAt: bucket.$createdAt as string,
        $updatedAt: bucket.$updatedAt as string,
      });
    }

    if (items.length < limit) break;
    cursor = (items[items.length - 1] as Record<string, unknown>).$id as string;
  }

  return all;
}

/**
 * List all functions
 */
async function listAllFunctions(
  functions: Functions | FunctionsOld,
  QueryClass: typeof Query | typeof QueryOld
): Promise<DiscoveredFunction[]> {
  const all: DiscoveredFunction[] = [];
  let cursor: string | undefined;
  const limit = 100;

  while (true) {
    const queries = cursor
      ? [QueryClass.cursorAfter(cursor), QueryClass.limit(limit)]
      : [QueryClass.limit(limit)];

    const response = await functions.list(queries);
    const items = response.functions as unknown[];

    for (const item of items) {
      const func = item as Record<string, unknown>;
      all.push({
        $id: func.$id as string,
        name: func.name as string,
        enabled: func.enabled as boolean,
        runtime: func.runtime as string,
        entrypoint: func.entrypoint as string,
        commands: (func.commands as string) || '',
        timeout: func.timeout as number,
        events: (func.events as string[]) || [],
        schedule: (func.schedule as string) || '',
        scopes: (func.scopes as string[]) || [],
        vars: (func.vars as Record<string, string>) || {},
        $createdAt: func.$createdAt as string,
        $updatedAt: func.$updatedAt as string,
      });
    }

    if (items.length < limit) break;
    cursor = (items[items.length - 1] as Record<string, unknown>).$id as string;
  }

  return all;
}

/**
 * List all deployments for a function
 */
async function listAllDeployments(
  functions: Functions | FunctionsOld,
  QueryClass: typeof Query | typeof QueryOld,
  functionId: string
): Promise<DiscoveredDeployment[]> {
  const all: DiscoveredDeployment[] = [];
  let cursor: string | undefined;
  const limit = 100;

  while (true) {
    const queries = cursor
      ? [QueryClass.cursorAfter(cursor), QueryClass.limit(limit)]
      : [QueryClass.limit(limit)];

    const response = await functions.listDeployments(functionId, queries);
    const items = response.deployments as unknown[];

    for (const item of items) {
      const dep = item as Record<string, unknown>;
      all.push({
        $id: dep.$id as string,
        functionId,
        resourceType: (dep.resourceType as string) || 'functions',
        entrypoint: dep.entrypoint as string,
        size: dep.size as number,
        buildId: (dep.buildId as string) || '',
        activate: dep.activate as boolean,
        status: dep.status as string,
        buildLogs: (dep.buildLogs as string) || '',
        buildTime: (dep.buildTime as number) || 0,
        $createdAt: dep.$createdAt as string,
        $updatedAt: dep.$updatedAt as string,
      });
    }

    if (items.length < limit) break;
    cursor = (items[items.length - 1] as Record<string, unknown>).$id as string;
  }

  return all;
}

/**
 * Get summary of discovered schema
 */
export function getSchemaSummary(schema: DiscoveredSchema): {
  databases: number;
  collections: number;
  attributes: number;
  indexes: number;
  buckets: number;
  functions: number;
  deployments: number;
} {
  let totalCollections = 0;
  let totalAttributes = 0;
  let totalIndexes = 0;
  let totalDeployments = 0;

  for (const collections of schema.collections.values()) {
    totalCollections += collections.length;
  }

  for (const attrs of schema.attributes.values()) {
    totalAttributes += attrs.length;
  }

  for (const idxs of schema.indexes.values()) {
    totalIndexes += idxs.length;
  }

  for (const deps of schema.deployments.values()) {
    totalDeployments += deps.length;
  }

  return {
    databases: schema.databases.length,
    collections: totalCollections,
    attributes: totalAttributes,
    indexes: totalIndexes,
    buckets: schema.buckets.length,
    functions: schema.functions.length,
    deployments: totalDeployments,
  };
}
