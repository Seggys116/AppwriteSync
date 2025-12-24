import {
  DocumentPatchRule,
  RenameFieldConfig,
  AddMetadataConfig,
  CleanupNullsConfig,
} from './types.js';

export function renameFields(document: any, mappings: Record<string, string>): any {
  const result = { ...document };

  for (const [oldKey, newKey] of Object.entries(mappings)) {
    if (oldKey in result) {
      result[newKey] = result[oldKey];
      delete result[oldKey];
    }
  }

  return result;
}

export function addMetadata(document: any, config: AddMetadataConfig): any {
  const metadata: any = {};

  if (config.sourceId && document.$id) {
    metadata._sourceId = document.$id;
  }

  if (config.timestamp) {
    metadata._migratedAt = new Date().toISOString();
  }

  if (config.customFields) {
    Object.assign(metadata, config.customFields);
  }

  return { ...document, ...metadata };
}

export function cleanupNulls(document: any, recursive: boolean = false): any {
  if (!document || typeof document !== 'object') {
    return document;
  }

  const result: any = {};

  for (const [key, value] of Object.entries(document)) {
    if (value !== null && value !== undefined) {
      if (recursive && typeof value === 'object' && !Array.isArray(value)) {
        result[key] = cleanupNulls(value, recursive);
      } else {
        result[key] = value;
      }
    }
  }

  return result;
}

export function applyDocumentPatches(
  document: any,
  rules: DocumentPatchRule[],
  collectionId?: string
): any {
  if (!document || typeof document !== 'object') {
    return document;
  }

  let result = { ...document };

  for (const rule of rules) {
    // Check if rule applies to this collection
    if (rule.applyToCollections && collectionId) {
      if (!rule.applyToCollections.includes(collectionId)) {
        continue;
      }
    }

    try {
      switch (rule.type) {
        case 'rename_field':
          result = renameFields(result, (rule.config as RenameFieldConfig).mappings);
          break;

        case 'add_metadata':
          result = addMetadata(result, rule.config as AddMetadataConfig);
          break;

        case 'cleanup_nulls':
          const cleanupConfig = rule.config as CleanupNullsConfig;
          result = cleanupNulls(result, cleanupConfig.recursive || false);
          break;

        case 'business_rule':
          // Business rules would require eval or a custom function registry
          // For now, skip this type as it's complex to implement safely
          break;
      }
    } catch (error) {
      console.error(`Error applying patch ${rule.type}:`, error);
    }
  }

  return result;
}
