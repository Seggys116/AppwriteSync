import { ResourceFilterRule, FilterCondition } from './types.js';

export function matchesCondition(value: any, condition: FilterCondition): boolean {
  switch (condition.operator) {
    case 'equals':
      return value === condition.value;

    case 'not_equals':
      return value !== condition.value;

    case 'contains':
      return String(value).includes(String(condition.value));

    case 'matches':
      try {
        return new RegExp(condition.value).test(String(value));
      } catch {
        return false;
      }

    case 'in':
      if (Array.isArray(condition.value)) {
        return condition.value.includes(value);
      }
      return false;

    default:
      return false;
  }
}

export function shouldSkipCollection(collectionId: string, rules: ResourceFilterRule[]): boolean {
  return rules.some(rule => {
    if (rule.type !== 'skip_collection') return false;
    return matchesCondition(collectionId, rule.condition);
  });
}

export function shouldSkipDocument(document: any, rules: ResourceFilterRule[]): boolean {
  return rules.some(rule => {
    if (rule.type !== 'skip_document') return false;

    const fieldValue = rule.condition.field
      ? document[rule.condition.field]
      : document;

    return matchesCondition(fieldValue, rule.condition);
  });
}

export function filterDocuments(documents: any[], rules: ResourceFilterRule[]): any[] {
  return documents.filter(doc => !shouldSkipDocument(doc, rules));
}

export function filterResponse(response: any, rules: ResourceFilterRule[], path: string): any {
  if (!response || typeof response !== 'object') {
    return response;
  }

  // Extract collection ID from path if present
  const collectionMatch = path.match(/\/collections\/([^/]+)/);
  const collectionId = collectionMatch ? collectionMatch[1] : undefined;

  // Check if entire collection should be skipped
  if (collectionId && shouldSkipCollection(collectionId, rules)) {
    // Return empty response structure
    if (response.documents) {
      return { ...response, documents: [], total: 0 };
    }
    return response;
  }

  // Filter documents if present
  if (response.documents && Array.isArray(response.documents)) {
    const filteredDocs = filterDocuments(response.documents, rules);
    return {
      ...response,
      documents: filteredDocs,
      total: filteredDocs.length,
    };
  }

  // Filter single document
  if (response.$id && shouldSkipDocument(response, rules)) {
    // Return 404-like response for filtered single document
    return null;
  }

  return response;
}
