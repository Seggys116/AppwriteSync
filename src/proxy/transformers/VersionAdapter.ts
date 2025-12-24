import { VersionCompatibilityConfig, AttributeTypeMapping } from './types.js';

// Attribute type mapping from v17 to v21
const V17_TO_V21_TYPE_MAP: AttributeTypeMapping = {
  'double': 'float',
};

// Reverse mapping from v21 to v17
const V21_TO_V17_TYPE_MAP: AttributeTypeMapping = {
  'float': 'double',
};

export function adaptAttributeType(
  attribute: any,
  sourceVersion: 'old' | 'new',
  targetVersion: 'old' | 'new'
): any {
  if (sourceVersion === targetVersion || !attribute || !attribute.type) {
    return attribute;
  }

  const result = { ...attribute };
  const typeMap = sourceVersion === 'old' ? V17_TO_V21_TYPE_MAP : V21_TO_V17_TYPE_MAP;

  if (result.type in typeMap) {
    result.type = typeMap[result.type];
  }

  return result;
}

export function adaptAttributes(
  attributes: any[],
  sourceVersion: 'old' | 'new',
  targetVersion: 'old' | 'new'
): any[] {
  if (!attributes || !Array.isArray(attributes)) {
    return attributes;
  }

  return attributes.map(attr => adaptAttributeType(attr, sourceVersion, targetVersion));
}

export function adaptCollection(
  collection: any,
  sourceVersion: 'old' | 'new',
  targetVersion: 'old' | 'new'
): any {
  if (!collection || typeof collection !== 'object') {
    return collection;
  }

  const result = { ...collection };

  if (result.attributes && Array.isArray(result.attributes)) {
    result.attributes = adaptAttributes(result.attributes, sourceVersion, targetVersion);
  }

  return result;
}

export function adaptResponse(
  response: any,
  config: VersionCompatibilityConfig,
  path: string
): any {
  if (!config.autoConvert) {
    return response;
  }

  if (config.sourceVersion === config.targetVersion) {
    return response;
  }

  if (!response || typeof response !== 'object') {
    return response;
  }

  let result = { ...response };

  // Adapt attributes in a single collection response
  if (result.attributes && Array.isArray(result.attributes)) {
    result.attributes = adaptAttributes(
      result.attributes,
      config.sourceVersion,
      config.targetVersion
    );
  }

  // Adapt collections array (list of collections)
  if (result.collections && Array.isArray(result.collections)) {
    result.collections = result.collections.map((col: any) =>
      adaptCollection(col, config.sourceVersion, config.targetVersion)
    );
  }

  // Adapt single collection
  if (path.includes('/collections/') && result.$id) {
    result = adaptCollection(result, config.sourceVersion, config.targetVersion);
  }

  // Adapt database response with nested collections
  if (result.databases && Array.isArray(result.databases)) {
    result.databases = result.databases.map((db: any) => {
      if (db.collections && Array.isArray(db.collections)) {
        return {
          ...db,
          collections: db.collections.map((col: any) =>
            adaptCollection(col, config.sourceVersion, config.targetVersion)
          ),
        };
      }
      return db;
    });
  }

  return result;
}
