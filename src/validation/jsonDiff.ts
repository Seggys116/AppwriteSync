/**
 * JSON Deep Diff Utility
 *
 * Computes structural differences between two JSON values and provides
 * human-readable formatting for terminal display.
 */

/**
 * Types of differences that can be detected
 */
export type DiffType = 'added' | 'removed' | 'changed' | 'type_changed';

/**
 * A single difference at a specific path
 */
export interface JsonDiff {
  type: DiffType;
  path: string;
  sourceValue?: unknown;
  destValue?: unknown;
}

/**
 * Check if a value is a plain object (not array, not null)
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Get the type name for a value
 */
function getTypeName(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Check if two values are deeply equal
 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(key => deepEqual(a[key], b[key]));
  }

  return false;
}

/**
 * Compute deep differences between two values
 *
 * @param source The source value
 * @param dest The destination value
 * @param path Current path (for nested calls)
 * @param maxDepth Maximum depth to traverse (default 10)
 * @returns Array of differences found
 */
export function computeJsonDiff(
  source: unknown,
  dest: unknown,
  path: string = '',
  maxDepth: number = 10
): JsonDiff[] {
  const diffs: JsonDiff[] = [];

  // Base case: max depth reached
  if (maxDepth <= 0) {
    if (!deepEqual(source, dest)) {
      diffs.push({
        type: 'changed',
        path: path || '(root)',
        sourceValue: source,
        destValue: dest,
      });
    }
    return diffs;
  }

  // Handle type differences
  const sourceType = getTypeName(source);
  const destType = getTypeName(dest);

  if (sourceType !== destType) {
    diffs.push({
      type: 'type_changed',
      path: path || '(root)',
      sourceValue: source,
      destValue: dest,
    });
    return diffs;
  }

  // Handle null/undefined
  if (source === null || source === undefined) {
    if (source !== dest) {
      diffs.push({
        type: 'changed',
        path: path || '(root)',
        sourceValue: source,
        destValue: dest,
      });
    }
    return diffs;
  }

  // Handle arrays
  if (Array.isArray(source) && Array.isArray(dest)) {
    const maxLen = Math.max(source.length, dest.length);

    for (let i = 0; i < maxLen; i++) {
      const itemPath = path ? `${path}[${i}]` : `[${i}]`;

      if (i >= source.length) {
        diffs.push({
          type: 'added',
          path: itemPath,
          destValue: dest[i],
        });
      } else if (i >= dest.length) {
        diffs.push({
          type: 'removed',
          path: itemPath,
          sourceValue: source[i],
        });
      } else {
        diffs.push(...computeJsonDiff(source[i], dest[i], itemPath, maxDepth - 1));
      }
    }

    return diffs;
  }

  // Handle objects
  if (isPlainObject(source) && isPlainObject(dest)) {
    const allKeys = new Set([...Object.keys(source), ...Object.keys(dest)]);

    for (const key of allKeys) {
      const keyPath = path ? `${path}.${key}` : key;
      const hasSource = key in source;
      const hasDest = key in dest;

      if (!hasSource) {
        diffs.push({
          type: 'added',
          path: keyPath,
          destValue: dest[key],
        });
      } else if (!hasDest) {
        diffs.push({
          type: 'removed',
          path: keyPath,
          sourceValue: source[key],
        });
      } else {
        diffs.push(...computeJsonDiff(source[key], dest[key], keyPath, maxDepth - 1));
      }
    }

    return diffs;
  }

  // Handle primitives
  if (source !== dest) {
    diffs.push({
      type: 'changed',
      path: path || '(root)',
      sourceValue: source,
      destValue: dest,
    });
  }

  return diffs;
}

/**
 * Format a value for display (with type awareness)
 */
export function formatDiffValue(value: unknown, maxLen: number = 50): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';

  if (typeof value === 'string') {
    // Check if it looks like encrypted data
    if (value.startsWith('{"data":"') && value.includes('"method"')) {
      return '[encrypted]';
    }
    if (value.length > maxLen) {
      return `"${value.substring(0, maxLen - 3)}..."`;
    }
    return `"${value}"`;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const preview = JSON.stringify(value);
    if (preview.length > maxLen) {
      return `[${value.length} items]`;
    }
    return preview;
  }

  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) return '{}';
    const preview = JSON.stringify(value);
    if (preview.length > maxLen) {
      return `{${keys.length} fields}`;
    }
    return preview;
  }

  return String(value);
}

/**
 * Format JSON diffs for terminal display with colors
 *
 * @param diffs Array of differences
 * @param maxDiffs Maximum number of diffs to show (default 20)
 * @returns Formatted string with blessed tags
 */
export function formatJsonDiffs(diffs: JsonDiff[], maxDiffs: number = 20): string {
  if (diffs.length === 0) {
    return '{green-fg}No differences{/green-fg}';
  }

  const lines: string[] = [];

  const displayDiffs = diffs.slice(0, maxDiffs);

  for (const diff of displayDiffs) {
    switch (diff.type) {
      case 'added':
        lines.push(
          `  {green-fg}+{/green-fg} {cyan-fg}${diff.path}{/cyan-fg}: ${formatDiffValue(diff.destValue)}`
        );
        break;

      case 'removed':
        lines.push(
          `  {red-fg}-{/red-fg} {cyan-fg}${diff.path}{/cyan-fg}: ${formatDiffValue(diff.sourceValue)}`
        );
        break;

      case 'changed':
        lines.push(
          `  {yellow-fg}~{/yellow-fg} {cyan-fg}${diff.path}{/cyan-fg}: ${formatDiffValue(diff.sourceValue)} -> ${formatDiffValue(diff.destValue)}`
        );
        break;

      case 'type_changed':
        lines.push(
          `  {magenta-fg}!{/magenta-fg} {cyan-fg}${diff.path}{/cyan-fg}: ${getTypeName(diff.sourceValue)} -> ${getTypeName(diff.destValue)}`
        );
        break;
    }
  }

  if (diffs.length > maxDiffs) {
    lines.push(`  {gray-fg}... and ${diffs.length - maxDiffs} more differences{/gray-fg}`);
  }

  return lines.join('\n');
}

/**
 * Pretty-print a JSON value for display
 */
export function prettyPrintJson(value: unknown, indent: number = 2): string {
  try {
    return JSON.stringify(value, null, indent);
  } catch {
    return String(value);
  }
}

/**
 * Compute a summary of differences
 */
export function summarizeDiffs(diffs: JsonDiff[]): {
  added: number;
  removed: number;
  changed: number;
  typeChanged: number;
} {
  return {
    added: diffs.filter(d => d.type === 'added').length,
    removed: diffs.filter(d => d.type === 'removed').length,
    changed: diffs.filter(d => d.type === 'changed').length,
    typeChanged: diffs.filter(d => d.type === 'type_changed').length,
  };
}
