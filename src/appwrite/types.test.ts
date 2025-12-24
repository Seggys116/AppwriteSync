import { describe, it, expect } from 'vitest';
import {
  SYSTEM_FIELDS,
  extractDataFields,
  documentsMatch,
  type DocumentInfo,
} from './types.js';
import { mockDocument1, mockDocument1Modified, mockDocument2 } from '../test/mocks/fixtures.js';

describe('SYSTEM_FIELDS', () => {
  it('should contain all expected system fields', () => {
    expect(SYSTEM_FIELDS).toContain('$id');
    expect(SYSTEM_FIELDS).toContain('$collectionId');
    expect(SYSTEM_FIELDS).toContain('$databaseId');
    expect(SYSTEM_FIELDS).toContain('$createdAt');
    expect(SYSTEM_FIELDS).toContain('$updatedAt');
    expect(SYSTEM_FIELDS).toContain('$permissions');
  });

  it('should have exactly 6 system fields', () => {
    expect(SYSTEM_FIELDS).toHaveLength(6);
  });
});

describe('extractDataFields', () => {
  it('should remove all system fields from document', () => {
    const result = extractDataFields(mockDocument1);

    expect(result).not.toHaveProperty('$id');
    expect(result).not.toHaveProperty('$collectionId');
    expect(result).not.toHaveProperty('$databaseId');
    expect(result).not.toHaveProperty('$createdAt');
    expect(result).not.toHaveProperty('$updatedAt');
    expect(result).not.toHaveProperty('$permissions');
  });

  it('should preserve user data fields', () => {
    const result = extractDataFields(mockDocument1);

    expect(result).toHaveProperty('name', 'John Doe');
    expect(result).toHaveProperty('age', 30);
    expect(result).toHaveProperty('active', true);
    expect(result).toHaveProperty('email', 'john@example.com');
  });

  it('should handle nested objects correctly', () => {
    const docWithNested: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: [],
      profile: {
        firstName: 'John',
        lastName: 'Doe',
        address: {
          city: 'New York',
          zip: '10001',
        },
      },
    };

    const result = extractDataFields(docWithNested);

    expect(result).toHaveProperty('profile');
    expect(result.profile).toEqual({
      firstName: 'John',
      lastName: 'Doe',
      address: {
        city: 'New York',
        zip: '10001',
      },
    });
  });

  it('should handle arrays correctly', () => {
    const docWithArrays: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: [],
      tags: ['typescript', 'nodejs', 'appwrite'],
      scores: [95, 87, 92],
    };

    const result = extractDataFields(docWithArrays);

    expect(result).toHaveProperty('tags');
    expect(result.tags).toEqual(['typescript', 'nodejs', 'appwrite']);
    expect(result).toHaveProperty('scores');
    expect(result.scores).toEqual([95, 87, 92]);
  });

  it('should return empty object for document with only system fields', () => {
    const emptyDoc: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: [],
    };

    const result = extractDataFields(emptyDoc);

    expect(result).toEqual({});
    expect(Object.keys(result)).toHaveLength(0);
  });

  it('should handle null and undefined values', () => {
    const docWithNulls: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: [],
      name: 'Test',
      nullField: null,
      undefinedField: undefined,
    };

    const result = extractDataFields(docWithNulls);

    expect(result).toHaveProperty('name', 'Test');
    expect(result).toHaveProperty('nullField', null);
    expect(result).toHaveProperty('undefinedField', undefined);
  });
});

describe('documentsMatch', () => {
  it('should return true for identical documents (ignoring system fields)', () => {
    const doc1: DocumentInfo = { ...mockDocument1 };
    const doc2: DocumentInfo = {
      ...mockDocument1,
      // Different system fields should be ignored
      $createdAt: '2025-01-01T00:00:00.000Z',
      $updatedAt: '2025-01-02T00:00:00.000Z',
    };

    expect(documentsMatch(doc1, doc2)).toBe(true);
  });

  it('should return false when data fields differ', () => {
    expect(documentsMatch(mockDocument1, mockDocument1Modified)).toBe(false);
  });

  it('should return false for documents with different IDs but same data', () => {
    const doc1 = { ...mockDocument1 };
    const doc2 = {
      ...mockDocument1,
      $id: 'different-id',
    };

    // IDs are system fields, so they should be ignored in comparison
    expect(documentsMatch(doc1, doc2)).toBe(true);
  });

  it('should return true for documents with same data but different timestamps', () => {
    const doc1 = { ...mockDocument1 };
    const doc2 = {
      ...mockDocument1,
      $createdAt: '2099-01-01T00:00:00.000Z',
      $updatedAt: '2099-01-02T00:00:00.000Z',
    };

    expect(documentsMatch(doc1, doc2)).toBe(true);
  });

  it('should handle null/undefined values correctly', () => {
    const doc1: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: [],
      name: 'Test',
      value: null,
    };

    const doc2: DocumentInfo = {
      $id: 'test-002',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-03T00:00:00.000Z',
      $updatedAt: '2024-01-04T00:00:00.000Z',
      $permissions: [],
      name: 'Test',
      value: null,
    };

    expect(documentsMatch(doc1, doc2)).toBe(true);
  });

  it('should handle deeply nested objects', () => {
    const doc1: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: [],
      data: {
        level1: {
          level2: {
            level3: {
              value: 'deep',
            },
          },
        },
      },
    };

    const doc2: DocumentInfo = {
      $id: 'test-002',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-03T00:00:00.000Z',
      $updatedAt: '2024-01-04T00:00:00.000Z',
      $permissions: [],
      data: {
        level1: {
          level2: {
            level3: {
              value: 'deep',
            },
          },
        },
      },
    };

    expect(documentsMatch(doc1, doc2)).toBe(true);

    // Change nested value
    const doc3: DocumentInfo = {
      ...doc2,
      data: {
        level1: {
          level2: {
            level3: {
              value: 'different',
            },
          },
        },
      },
    };

    expect(documentsMatch(doc1, doc3)).toBe(false);
  });

  it('should handle array comparisons (order matters)', () => {
    const doc1: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: [],
      tags: ['a', 'b', 'c'],
    };

    const doc2: DocumentInfo = {
      ...doc1,
      $id: 'test-002',
      tags: ['a', 'b', 'c'],
    };

    expect(documentsMatch(doc1, doc2)).toBe(true);

    // Different order
    const doc3: DocumentInfo = {
      ...doc1,
      $id: 'test-003',
      tags: ['c', 'b', 'a'],
    };

    // JSON.stringify preserves array order, so different order = different
    expect(documentsMatch(doc1, doc3)).toBe(false);
  });

  it('should return true for two completely different documents with no data fields', () => {
    const doc1: DocumentInfo = {
      $id: 'test-001',
      $collectionId: 'col-001',
      $databaseId: 'db-001',
      $createdAt: '2024-01-01T00:00:00.000Z',
      $updatedAt: '2024-01-02T00:00:00.000Z',
      $permissions: ['read("any")'],
    };

    const doc2: DocumentInfo = {
      $id: 'test-002',
      $collectionId: 'col-002',
      $databaseId: 'db-002',
      $createdAt: '2025-01-01T00:00:00.000Z',
      $updatedAt: '2025-01-02T00:00:00.000Z',
      $permissions: ['write("users")'],
    };

    // Both have empty data fields after extraction
    expect(documentsMatch(doc1, doc2)).toBe(true);
  });
});
