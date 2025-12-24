import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockOldProfile, mockNewProfile } from '../test/mocks/fixtures.js';

// Create mock client instance factory
function createMockClientInstance() {
  return {
    setEndpoint: vi.fn().mockReturnThis(),
    setProject: vi.fn().mockReturnThis(),
    setKey: vi.fn().mockReturnThis(),
  };
}

// Create mock databases factory
function createMockDatabases(listFn = vi.fn().mockResolvedValue({ databases: [], total: 0 })) {
  return {
    list: listFn,
  };
}

// Store mock instances for assertions
let mockNewClientInstance: ReturnType<typeof createMockClientInstance>;
let mockOldClientInstance: ReturnType<typeof createMockClientInstance>;
let mockNewDatabases: ReturnType<typeof createMockDatabases>;
let mockOldDatabases: ReturnType<typeof createMockDatabases>;

// Mock the SDK modules
vi.mock('node-appwrite', () => {
  return {
    Client: vi.fn().mockImplementation(function(this: any) {
      mockNewClientInstance = createMockClientInstance();
      Object.assign(this, mockNewClientInstance);
      return this;
    }),
    Databases: vi.fn().mockImplementation(function(this: any) {
      mockNewDatabases = createMockDatabases();
      Object.assign(this, mockNewDatabases);
      return this;
    }),
    Storage: vi.fn().mockImplementation(function(this: any) {
      return this;
    }),
  };
});

vi.mock('node-appwrite-source', () => {
  return {
    Client: vi.fn().mockImplementation(function(this: any) {
      mockOldClientInstance = createMockClientInstance();
      Object.assign(this, mockOldClientInstance);
      return this;
    }),
    Databases: vi.fn().mockImplementation(function(this: any) {
      mockOldDatabases = createMockDatabases();
      Object.assign(this, mockOldDatabases);
      return this;
    }),
    Storage: vi.fn().mockImplementation(function(this: any) {
      return this;
    }),
  };
});

describe('client module', () => {
  let createClient: typeof import('./client.js').createClient;
  let testConnection: typeof import('./client.js').testConnection;

  beforeEach(async () => {
    vi.clearAllMocks();
    // Reset the mock instances
    mockNewClientInstance = createMockClientInstance();
    mockOldClientInstance = createMockClientInstance();
    mockNewDatabases = createMockDatabases();
    mockOldDatabases = createMockDatabases();

    // Import fresh module
    const clientModule = await import('./client.js');
    createClient = clientModule.createClient;
    testConnection = clientModule.testConnection;
  });

  describe('createClient', () => {
    it('should create new SDK client for version="new" profile', async () => {
      const { Client } = await import('node-appwrite');

      createClient(mockNewProfile);

      expect(Client).toHaveBeenCalled();
    });

    it('should create old SDK client for version="old" profile', async () => {
      const { Client } = await import('node-appwrite-source');

      createClient(mockOldProfile);

      expect(Client).toHaveBeenCalled();
    });

    it('should set correct endpoint', () => {
      const result = createClient(mockNewProfile);

      expect(result.client.setEndpoint).toHaveBeenCalledWith(mockNewProfile.endpoint);
    });

    it('should set correct project ID', () => {
      const result = createClient(mockNewProfile);

      expect(result.client.setProject).toHaveBeenCalledWith(mockNewProfile.projectId);
    });

    it('should set API key correctly', () => {
      const result = createClient(mockNewProfile);

      expect(result.client.setKey).toHaveBeenCalledWith(mockNewProfile.apiKey);
    });

    it('should return correct isNew flag for new profile', () => {
      const result = createClient(mockNewProfile);

      expect(result.isNew).toBe(true);
    });

    it('should return correct isNew flag for old profile', () => {
      const result = createClient(mockOldProfile);

      expect(result.isNew).toBe(false);
    });

    it('should create databases client', () => {
      const result = createClient(mockNewProfile);

      expect(result.databases).toBeDefined();
    });

    it('should create storage client', () => {
      const result = createClient(mockNewProfile);

      expect(result.storage).toBeDefined();
    });
  });

  describe('testConnection', () => {
    it('should return success:true when databases.list() succeeds', async () => {
      const result = await testConnection(mockNewProfile);

      expect(result.success).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should return success:false with error message on failure', async () => {
      // Override the Databases mock to throw
      const { Databases } = await import('node-appwrite');
      vi.mocked(Databases).mockImplementationOnce(function(this: any) {
        this.list = vi.fn().mockRejectedValue(new Error('Connection failed'));
        return this;
      });

      const result = await testConnection(mockNewProfile);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Connection failed');
    });

    it('should handle network errors gracefully', async () => {
      const { Databases } = await import('node-appwrite');
      vi.mocked(Databases).mockImplementationOnce(function(this: any) {
        this.list = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
        return this;
      });

      const result = await testConnection(mockNewProfile);

      expect(result.success).toBe(false);
      expect(result.error).toContain('ECONNREFUSED');
    });

    it('should handle authentication errors', async () => {
      const { Databases } = await import('node-appwrite');
      vi.mocked(Databases).mockImplementationOnce(function(this: any) {
        this.list = vi.fn().mockRejectedValue(new Error('Invalid API Key'));
        return this;
      });

      const result = await testConnection(mockNewProfile);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid API Key');
    });

    it('should handle non-Error throws', async () => {
      const { Databases } = await import('node-appwrite');
      vi.mocked(Databases).mockImplementationOnce(function(this: any) {
        this.list = vi.fn().mockRejectedValue('String error');
        return this;
      });

      const result = await testConnection(mockNewProfile);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unknown error');
    });
  });
});
