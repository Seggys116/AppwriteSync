/**
 * Data Transformers
 *
 * Handles data transformation between Appwrite versions 1.7.4 and 1.8.1.
 *
 * Key differences:
 * - 1.7.4 (utopia-php/database v0.69): INT(11) primary keys, $internalId
 * - 1.8.1 (utopia-php/database v3.x): BIGINT primary keys, $sequence
 */

import type { AppwriteVersion, DocumentData, UserData, SessionData } from '../types.js';

// Maximum value for INT(11) UNSIGNED
const MAX_INT11 = 4294967295; // 2^32 - 1

/**
 * Transformer options
 */
export interface TransformOptions {
  sourceVersion: AppwriteVersion;
  destVersion: AppwriteVersion;
  preserveTimestamps: boolean;
}

/**
 * Transformation result
 */
export interface TransformResult<T> {
  data: T;
  warnings: string[];
  errors: string[];
}

/**
 * Check if transformation between versions is supported
 */
export function isTransformSupported(
  sourceVersion: AppwriteVersion,
  destVersion: AppwriteVersion
): boolean {
  // All combinations are supported
  return true;
}

/**
 * Get transformation warnings before starting transfer
 */
export function getTransformWarnings(
  sourceVersion: AppwriteVersion,
  destVersion: AppwriteVersion
): string[] {
  const warnings: string[] = [];

  if (sourceVersion === '1.8.1' && destVersion === '1.7.4') {
    warnings.push(
      'Transferring from 1.8.1 to 1.7.4: BIGINT IDs exceeding INT(11) range will cause errors'
    );
    warnings.push(
      'Spatial attributes (POINT, LINESTRING, POLYGON) are not supported in 1.7.4'
    );
  }

  if (sourceVersion === '1.7.4' && destVersion === '1.8.1') {
    warnings.push(
      'Transferring from 1.7.4 to 1.8.1: INT(11) to BIGINT conversion is automatic'
    );
  }

  return warnings;
}

/**
 * Transform a document between versions
 */
export function transformDocument(
  doc: DocumentData,
  options: TransformOptions
): TransformResult<DocumentData> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const transformed = { ...doc };

  // Handle ID transformation
  if (options.sourceVersion === '1.8.1' && options.destVersion === '1.7.4') {
    // Check if BIGINT ID fits in INT(11)
    if (doc._id > MAX_INT11) {
      errors.push(`Document ${doc._uid} has _id ${doc._id} which exceeds INT(11) max value`);
    }
  }

  // Timestamps are preserved regardless of version
  // The _createdAt and _updatedAt fields have the same format

  // Handle permissions format
  if (typeof doc._permissions === 'string') {
    try {
      // Parse and re-stringify to ensure consistent format
      const perms = JSON.parse(doc._permissions);
      transformed._permissions = JSON.stringify(perms);
    } catch {
      // Keep as-is if not valid JSON
      warnings.push(`Document ${doc._uid} has invalid permissions format`);
    }
  }

  return { data: transformed, warnings, errors };
}

/**
 * Transform a user between versions
 */
export function transformUser(
  user: UserData,
  options: TransformOptions
): TransformResult<UserData> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const transformed = { ...user };

  // Check ID range for 1.8.1 -> 1.7.4
  if (options.sourceVersion === '1.8.1' && options.destVersion === '1.7.4') {
    if (user._id > MAX_INT11) {
      errors.push(`User ${user._uid} has _id ${user._id} which exceeds INT(11) max value`);
    }
  }

  // Password hash and options are preserved across versions
  // The hash algorithms (argon2, bcrypt, etc.) are compatible

  // TOTP secrets are in the same format between versions

  // Hash options might have different defaults
  if (!transformed.hashOptions) {
    if (options.destVersion === '1.8.1') {
      // Default argon2 options for 1.8.1
      transformed.hashOptions = {
        memoryCost: 65536,
        timeCost: 4,
        threads: 3,
      };
    } else {
      // Default argon2 options for 1.7.4
      transformed.hashOptions = {
        memoryCost: 2048,
        timeCost: 4,
        threads: 3,
      };
    }
    warnings.push(`User ${user._uid} had no hashOptions, using defaults`);
  }

  return { data: transformed, warnings, errors };
}

/**
 * Transform a session between versions
 */
export function transformSession(
  session: SessionData,
  options: TransformOptions
): TransformResult<SessionData> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const transformed = { ...session };

  // Check ID range for 1.8.1 -> 1.7.4
  if (options.sourceVersion === '1.8.1' && options.destVersion === '1.7.4') {
    if (session._id > MAX_INT11) {
      errors.push(`Session ${session._uid} has _id ${session._id} which exceeds INT(11) max value`);
    }
  }

  // Session secrets and OAuth tokens are preserved as-is
  // The encryption is handled at the Appwrite application level, not database

  // Ensure factors is an array
  if (!Array.isArray(transformed.factors)) {
    transformed.factors = [];
    warnings.push(`Session ${session._uid} had invalid factors, reset to empty array`);
  }

  return { data: transformed, warnings, errors };
}

/**
 * Transform collection attribute metadata
 */
export function transformAttribute(
  attr: Record<string, unknown>,
  options: TransformOptions
): TransformResult<Record<string, unknown>> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const transformed = { ...attr };

  // Check for spatial types when going to 1.7.4
  if (options.destVersion === '1.7.4') {
    const type = attr.type as string;
    if (['point', 'linestring', 'polygon'].includes(type?.toLowerCase())) {
      errors.push(`Attribute ${attr.key} has spatial type "${type}" which is not supported in 1.7.4`);
    }
  }

  // Format options are generally compatible
  // The main difference is spatial types which we check above

  return { data: transformed, warnings, errors };
}

/**
 * Validate that a batch of documents can be transferred
 */
export function validateDocumentBatch(
  docs: DocumentData[],
  options: TransformOptions
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (options.sourceVersion === '1.8.1' && options.destVersion === '1.7.4') {
    for (const doc of docs) {
      if (doc._id > MAX_INT11) {
        errors.push(`Document ${doc._uid} has _id ${doc._id} exceeding INT(11) max`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Check if a specific attribute type is supported in destination version
 */
export function isAttributeTypeSupported(
  attrType: string,
  destVersion: AppwriteVersion
): boolean {
  const spatialTypes = ['point', 'linestring', 'polygon'];

  if (destVersion === '1.7.4' && spatialTypes.includes(attrType.toLowerCase())) {
    return false;
  }

  return true;
}

/**
 * Get list of unsupported attribute types for a version
 */
export function getUnsupportedAttributeTypes(version: AppwriteVersion): string[] {
  if (version === '1.7.4') {
    return ['point', 'linestring', 'polygon'];
  }
  return [];
}

/**
 * Transform permission string format if needed
 */
export function transformPermissions(
  permissions: string | string[],
  _options: TransformOptions
): string[] {
  // Parse if string
  let permsArray: string[];
  if (typeof permissions === 'string') {
    try {
      permsArray = JSON.parse(permissions);
    } catch {
      permsArray = [];
    }
  } else {
    permsArray = permissions;
  }

  // Ensure array
  if (!Array.isArray(permsArray)) {
    return [];
  }

  // Permission format is consistent between versions
  // Format: "read("user:123")" or "write("any")"
  return permsArray;
}

/**
 * Transform internal ID field name in queries
 * v0.69 uses $internalId, v3.x uses $sequence in Document class
 * But the actual column is always _id in the database
 */
export function transformInternalIdQuery(
  query: string,
  sourceVersion: AppwriteVersion,
  destVersion: AppwriteVersion
): string {
  // In SQL, the column is always _id
  // This function is for transforming queries that use the PHP property names
  if (sourceVersion !== destVersion) {
    if (sourceVersion === '1.7.4') {
      // $internalId -> $sequence
      return query.replace(/\$internalId/g, '$sequence');
    } else {
      // $sequence -> $internalId
      return query.replace(/\$sequence/g, '$internalId');
    }
  }
  return query;
}

/**
 * Estimate data size change after transformation
 */
export function estimateTransformSizeChange(
  sourceVersion: AppwriteVersion,
  destVersion: AppwriteVersion,
  rowCount: number
): { sizeChange: number; description: string } {
  if (sourceVersion === '1.7.4' && destVersion === '1.8.1') {
    // INT(11) -> BIGINT doubles the ID column size
    const sizeIncrease = rowCount * 4; // 4 extra bytes per row for _id
    return {
      sizeChange: sizeIncrease,
      description: `~${formatBytes(sizeIncrease)} increase (INT to BIGINT conversion)`,
    };
  }

  if (sourceVersion === '1.8.1' && destVersion === '1.7.4') {
    // BIGINT -> INT(11) halves the ID column size
    const sizeDecrease = rowCount * -4;
    return {
      sizeChange: sizeDecrease,
      description: `~${formatBytes(Math.abs(sizeDecrease))} decrease (BIGINT to INT conversion)`,
    };
  }

  return { sizeChange: 0, description: 'No size change' };
}

/**
 * Format bytes to human readable
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
