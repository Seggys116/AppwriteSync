/**
 * Validation Comparator
 *
 * Core comparison logic for database validation.
 * Compares records from source and destination databases,
 * ignoring $ prefixed metadata fields except $id.
 */

import type {
  RecordDiff,
  FieldDiff,
  ResourceValidationResult,
  NestedDiff,
} from './types.js';
import { computeJsonDiff } from './jsonDiff.js';

/**
 * Fields to always ignore when comparing (metadata fields)
 */
const IGNORED_FIELDS = new Set([
  '_createdAt',
  '_updatedAt',
  '_permissions',
  '$createdAt',
  '$updatedAt',
  '$permissions',
  '$databaseId',
  '$collectionId',
]);

/**
 * Fields used for ID matching
 */
const ID_FIELDS = ['_uid', '_id', '$id'];

/**
 * Extract ID from a record using known ID field names
 */
export function extractRecordId(record: Record<string, unknown>): string {
  for (const field of ID_FIELDS) {
    if (record[field] !== undefined && record[field] !== null) {
      return String(record[field]);
    }
  }
  throw new Error('Record has no identifiable ID field');
}

/**
 * Filter record fields to only include comparable fields.
 * Removes all metadata fields except the ID.
 */
export function filterComparableFields(
  record: Record<string, unknown>
): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    // Keep _uid as it's the main identifier
    if (key === '_uid') {
      filtered[key] = value;
      continue;
    }

    // Skip ignored metadata fields
    if (IGNORED_FIELDS.has(key)) {
      continue;
    }

    // Skip internal _id (auto-increment, will differ between instances)
    if (key === '_id') {
      continue;
    }

    // Skip other $ prefixed fields (Appwrite metadata)
    if (key.startsWith('$')) {
      continue;
    }

    // Skip internal reference IDs (these are internal auto-increment IDs that will differ)
    if (key.endsWith('InternalId')) {
      continue;
    }

    filtered[key] = value;
  }

  return filtered;
}

/**
 * Compare two values for equality (handles deep comparison)
 */
export function valuesEqual(a: unknown, b: unknown): boolean {
  // Null/undefined check
  if (a === null && b === null) return true;
  if (a === undefined && b === undefined) return true;
  if (a === null || b === null) return false;
  if (a === undefined || b === undefined) return false;

  // Primitive equality
  if (a === b) return true;

  // Type mismatch
  if (typeof a !== typeof b) return false;

  // Date comparison
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }

  // Date vs string comparison (handle DB date representations)
  if (a instanceof Date && typeof b === 'string') {
    return a.getTime() === new Date(b).getTime();
  }
  if (typeof a === 'string' && b instanceof Date) {
    return new Date(a).getTime() === b.getTime();
  }

  // Array comparison
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((val, i) => valuesEqual(val, b[i]));
  }

  // Object comparison
  if (typeof a === 'object' && typeof b === 'object') {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj);
    const bKeys = Object.keys(bObj);

    if (aKeys.length !== bKeys.length) return false;

    return aKeys.every(key =>
      Object.prototype.hasOwnProperty.call(bObj, key) &&
      valuesEqual(aObj[key], bObj[key])
    );
  }

  return false;
}

/**
 * Check if a value is a complex type (object or array)
 */
function isComplexValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  return typeof value === 'object';
}

/**
 * Compare two records and return field-level differences
 * For object/array fields, computes nested diffs showing specific changes
 */
export function compareRecords(
  source: Record<string, unknown>,
  dest: Record<string, unknown>
): FieldDiff[] {
  const sourceFiltered = filterComparableFields(source);
  const destFiltered = filterComparableFields(dest);

  const differences: FieldDiff[] = [];
  const allKeys = new Set([
    ...Object.keys(sourceFiltered),
    ...Object.keys(destFiltered),
  ]);

  for (const key of allKeys) {
    // Skip _uid in diff output (it's used for matching, not comparison)
    if (key === '_uid') continue;

    const sourceValue = sourceFiltered[key];
    const destValue = destFiltered[key];

    if (!valuesEqual(sourceValue, destValue)) {
      const fieldDiff: FieldDiff = {
        field: key,
        sourceValue,
        destValue,
      };

      // For complex values, compute nested diffs
      if (isComplexValue(sourceValue) || isComplexValue(destValue)) {
        const jsonDiffs = computeJsonDiff(sourceValue, destValue, '');
        if (jsonDiffs.length > 0) {
          fieldDiff.nestedDiffs = jsonDiffs.map(d => ({
            type: d.type,
            path: d.path || key,
            sourceValue: d.sourceValue,
            destValue: d.destValue,
          })) as NestedDiff[];
        }
      }

      differences.push(fieldDiff);
    }
  }

  return differences;
}

/**
 * Compare two arrays of records and return differences
 */
export function compareRecordSets(
  sourceRecords: Record<string, unknown>[],
  destRecords: Record<string, unknown>[],
  resourceType: string
): ResourceValidationResult {
  const sourceMap = new Map<string, Record<string, unknown>>();
  const destMap = new Map<string, Record<string, unknown>>();

  // Build maps by ID
  for (const record of sourceRecords) {
    try {
      const id = extractRecordId(record);
      sourceMap.set(id, record);
    } catch {
      // Skip records without valid IDs
    }
  }

  for (const record of destRecords) {
    try {
      const id = extractRecordId(record);
      destMap.set(id, record);
    } catch {
      // Skip records without valid IDs
    }
  }

  const differences: RecordDiff[] = [];
  let matchingCount = 0;

  // Check source records against destination
  for (const [id, sourceRecord] of sourceMap) {
    const destRecord = destMap.get(id);

    if (!destRecord) {
      differences.push({
        id,
        status: 'source_only',
        resourceType,
        sourceRecord,
      });
    } else {
      const fieldDiffs = compareRecords(sourceRecord, destRecord);
      if (fieldDiffs.length === 0) {
        matchingCount++;
      } else {
        differences.push({
          id,
          status: 'different',
          resourceType,
          fields: fieldDiffs,
          sourceRecord,
          destRecord,
        });
      }
    }
  }

  // Check for dest-only records
  for (const [id, destRecord] of destMap) {
    if (!sourceMap.has(id)) {
      differences.push({
        id,
        status: 'dest_only',
        resourceType,
        destRecord,
      });
    }
  }

  const sourceOnlyCount = differences.filter(d => d.status === 'source_only').length;
  const destOnlyCount = differences.filter(d => d.status === 'dest_only').length;
  const differentCount = differences.filter(d => d.status === 'different').length;

  return {
    resourceType,
    sourceCount: sourceRecords.length,
    destCount: destRecords.length,
    matchingCount,
    sourceOnlyCount,
    destOnlyCount,
    differentCount,
    differences,
  };
}
