/**
 * Attribute Modifications
 *
 * Type definitions and utilities for tracking attribute schema modifications
 * during transfer. Enables users to change attribute types, encryption settings,
 * sizes, and other properties before transfer.
 */

import type { CryptoConfig } from './types.js';

/**
 * Supported attribute types that can be modified
 */
export type ModifiableAttributeType =
  | 'string'
  | 'integer'
  | 'float'
  | 'boolean'
  | 'datetime'
  | 'email'
  | 'ip'
  | 'url'
  | 'enum';

/**
 * Attribute properties that can be modified
 */
export interface AttributeProperties {
  type: string;
  size?: number;
  required: boolean;
  array: boolean;
  encrypt?: boolean;
  min?: number;
  max?: number;
  elements?: string[];
  default?: unknown;
}

/**
 * Represents a modification to a single attribute
 */
export interface AttributeModification {
  /** Database ID (API ID) */
  databaseId: string;
  /** Collection ID (API ID) */
  collectionId: string;
  /** Attribute key */
  attributeKey: string;

  /** Original values from source discovery */
  original: AttributeProperties;

  /** Modified values (what user changed to) */
  modified: AttributeProperties;
}

/**
 * Collection of all attribute modifications
 * Key format: "databaseId:collectionId:attributeKey"
 */
export type AttributeModificationMap = Map<string, AttributeModification>;

/**
 * Result from the schema editor screen
 */
export interface SchemaEditorResult {
  cancelled: boolean;
  modifications?: AttributeModificationMap;
}

/**
 * Encryption change specification for a single attribute
 */
export interface EncryptionChange {
  attributeKey: string;
  collectionKey: string; // "dbId:collId"
  fromEncrypted: boolean;
  toEncrypted: boolean;
}

/**
 * Type change specification for a single attribute
 */
export interface TypeChange {
  attributeKey: string;
  collectionKey: string;
  fromType: string;
  toType: ModifiableAttributeType;
  options?: {
    elements?: string[]; // For enum conversions
    size?: number; // For string size changes
  };
}

/**
 * Generate a modification map key from components
 */
export function makeModificationKey(
  databaseId: string,
  collectionId: string,
  attributeKey: string
): string {
  return `${databaseId}:${collectionId}:${attributeKey}`;
}

/**
 * Parse a modification map key into components
 */
export function parseModificationKey(key: string): {
  databaseId: string;
  collectionId: string;
  attributeKey: string;
} | null {
  const parts = key.split(':');
  if (parts.length !== 3) return null;
  return {
    databaseId: parts[0],
    collectionId: parts[1],
    attributeKey: parts[2],
  };
}

/**
 * Check if an attribute has been modified
 */
export function isModified(mod: AttributeModification): boolean {
  const { original, modified } = mod;

  return (
    original.type !== modified.type ||
    original.size !== modified.size ||
    original.required !== modified.required ||
    original.array !== modified.array ||
    original.encrypt !== modified.encrypt ||
    original.min !== modified.min ||
    original.max !== modified.max ||
    !arraysEqual(original.elements, modified.elements)
  );
}

/**
 * Get encryption change for a modification (if any)
 */
export function getEncryptionChange(
  mod: AttributeModification
): EncryptionChange | null {
  if (mod.original.encrypt === mod.modified.encrypt) {
    return null;
  }

  return {
    attributeKey: mod.attributeKey,
    collectionKey: `${mod.databaseId}:${mod.collectionId}`,
    fromEncrypted: mod.original.encrypt ?? false,
    toEncrypted: mod.modified.encrypt ?? false,
  };
}

/**
 * Get type change for a modification (if any)
 */
export function getTypeChange(mod: AttributeModification): TypeChange | null {
  if (mod.original.type === mod.modified.type) {
    return null;
  }

  return {
    attributeKey: mod.attributeKey,
    collectionKey: `${mod.databaseId}:${mod.collectionId}`,
    fromType: mod.original.type,
    toType: mod.modified.type as ModifiableAttributeType,
    options: {
      elements: mod.modified.elements,
      size: mod.modified.size,
    },
  };
}

/**
 * Get a human-readable summary of modifications
 */
export function getModificationSummary(mod: AttributeModification): string[] {
  const changes: string[] = [];

  if (mod.original.type !== mod.modified.type) {
    changes.push(`type: ${mod.original.type} -> ${mod.modified.type}`);
  }

  if (mod.original.encrypt !== mod.modified.encrypt) {
    changes.push(mod.modified.encrypt ? 'encrypt ON' : 'encrypt OFF');
  }

  if (mod.original.size !== mod.modified.size) {
    changes.push(`size: ${mod.original.size || 'default'} -> ${mod.modified.size || 'default'}`);
  }

  if (mod.original.required !== mod.modified.required) {
    changes.push(mod.modified.required ? 'required ON' : 'required OFF');
  }

  if (mod.original.array !== mod.modified.array) {
    changes.push(mod.modified.array ? 'array ON' : 'array OFF');
  }

  if (mod.original.min !== mod.modified.min) {
    changes.push(`min: ${mod.original.min ?? 'none'} -> ${mod.modified.min ?? 'none'}`);
  }

  if (mod.original.max !== mod.modified.max) {
    changes.push(`max: ${mod.original.max ?? 'none'} -> ${mod.modified.max ?? 'none'}`);
  }

  if (!arraysEqual(mod.original.elements, mod.modified.elements)) {
    changes.push(`elements: [${mod.modified.elements?.join(', ') || ''}]`);
  }

  return changes;
}

/**
 * Filter modifications to only include actual changes
 */
export function filterActualModifications(
  modifications: AttributeModificationMap
): AttributeModificationMap {
  const filtered = new Map<string, AttributeModification>();

  for (const [key, mod] of modifications) {
    if (isModified(mod)) {
      filtered.set(key, mod);
    }
  }

  return filtered;
}

/**
 * Get all encryption changes from modifications
 */
export function getAllEncryptionChanges(
  modifications: AttributeModificationMap
): Map<string, EncryptionChange> {
  const changes = new Map<string, EncryptionChange>();

  for (const [key, mod] of modifications) {
    const change = getEncryptionChange(mod);
    if (change) {
      changes.set(key, change);
    }
  }

  return changes;
}

/**
 * Get all type changes from modifications
 */
export function getAllTypeChanges(
  modifications: AttributeModificationMap
): Map<string, TypeChange> {
  const changes = new Map<string, TypeChange>();

  for (const [key, mod] of modifications) {
    const change = getTypeChange(mod);
    if (change) {
      changes.set(key, change);
    }
  }

  return changes;
}

/**
 * Validate that a modification is valid
 */
export function validateModification(mod: AttributeModification): string[] {
  const errors: string[] = [];

  // Only string types can be encrypted
  if (mod.modified.encrypt && mod.modified.type !== 'string') {
    errors.push('Only string attributes can be encrypted');
  }

  // Enum requires at least one element
  if (mod.modified.type === 'enum') {
    if (!mod.modified.elements || mod.modified.elements.length === 0) {
      errors.push('Enum attributes require at least one element');
    }
  }

  // String size constraints
  if (mod.modified.type === 'string' && mod.modified.size !== undefined) {
    if (mod.modified.size < 1 || mod.modified.size > 1073741824) {
      errors.push('String size must be between 1 and 1073741824');
    }
  }

  // Min/max validation for numeric types
  if (mod.modified.type === 'integer' || mod.modified.type === 'float') {
    if (
      mod.modified.min !== undefined &&
      mod.modified.max !== undefined &&
      mod.modified.min > mod.modified.max
    ) {
      errors.push('Min value must be less than or equal to max value');
    }
  }

  return errors;
}

function arraysEqual(a?: string[], b?: string[]): boolean {
  if (a === b) return true;
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;

  const sortedA = [...a].sort();
  const sortedB = [...b].sort();

  return sortedA.every((val, i) => val === sortedB[i]);
}
