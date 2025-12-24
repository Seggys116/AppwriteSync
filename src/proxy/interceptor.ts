import { ProxyConfig } from './types.js';
import { filterResponse } from './transformers/ResourceFilter.js';
import { adaptResponse } from './transformers/VersionAdapter.js';
import { applyFieldTransformations } from './transformers/FieldTransformer.js';
import { applyDocumentPatches } from './transformers/DocumentPatcher.js';

export interface InterceptionResult {
  transformedBody: any;
  transformationCount: number;
}

export function interceptResponse(
  response: any,
  path: string,
  config: ProxyConfig
): InterceptionResult {
  let transformationCount = 0;
  let result = response;

  try {
    // Step 1: Resource Filtering (skip unwanted resources)
    if (config.transformations.resourceFiltering.length > 0) {
      const filtered = filterResponse(result, config.transformations.resourceFiltering, path);
      if (filtered !== result) {
        transformationCount++;
        result = filtered;
      }

      // If resource was filtered out completely, return early
      if (result === null) {
        return { transformedBody: null, transformationCount };
      }
    }

    // Step 2: Version Compatibility (adapt between v17 and v21)
    if (config.transformations.versionCompatibility.autoConvert) {
      const adapted = adaptResponse(result, config.transformations.versionCompatibility, path);
      if (adapted !== result) {
        transformationCount++;
        result = adapted;
      }
    }

    // Extract collection ID from path for collection-specific rules
    const collectionMatch = path.match(/\/collections\/([^/]+)/);
    const collectionId = collectionMatch ? collectionMatch[1] : undefined;

    // Step 3: Field Transformations (email, phone, datetime, URL)
    if (config.transformations.fieldTransformations.length > 0) {
      result = transformDocumentsInResponse(
        result,
        (doc: any) => {
          const transformed = applyFieldTransformations(
            doc,
            config.transformations.fieldTransformations
          );
          if (transformed !== doc) transformationCount++;
          return transformed;
        }
      );
    }

    // Step 4: Document Patching (rename fields, add metadata, cleanup nulls)
    if (config.transformations.documentPatching.length > 0) {
      result = transformDocumentsInResponse(
        result,
        (doc: any) => {
          const patched = applyDocumentPatches(
            doc,
            config.transformations.documentPatching,
            collectionId
          );
          if (patched !== doc) transformationCount++;
          return patched;
        }
      );
    }

    return { transformedBody: result, transformationCount };
  } catch (error) {
    console.error('Error intercepting response:', error);
    return { transformedBody: response, transformationCount: 0 };
  }
}

function transformDocumentsInResponse(
  response: any,
  transformer: (doc: any) => any
): any {
  if (!response || typeof response !== 'object') {
    return response;
  }

  const result = { ...response };

  // Transform array of documents
  if (result.documents && Array.isArray(result.documents)) {
    result.documents = result.documents.map(transformer);
  }

  // Transform single document (has $id field)
  if (result.$id && !result.documents) {
    return transformer(result);
  }

  // Transform collections with nested documents
  if (result.collections && Array.isArray(result.collections)) {
    result.collections = result.collections.map((col: any) => {
      if (col.documents && Array.isArray(col.documents)) {
        return {
          ...col,
          documents: col.documents.map(transformer),
        };
      }
      return col;
    });
  }

  return result;
}
