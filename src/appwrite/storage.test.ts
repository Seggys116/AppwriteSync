import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  listBuckets,
  listFiles,
  getFileCount,
  downloadFile,
  createBucket,
  uploadFile,
  getFile,
} from './storage.js';
import { createMockClients } from '../test/mocks/appwrite.js';
import { mockBuckets, mockFiles, mockBucket1, mockFile1, createMockFileList } from '../test/mocks/fixtures.js';

// Mock InputFile
vi.mock('node-appwrite/file', () => ({
  InputFile: {
    fromBuffer: vi.fn((buffer: Buffer, name: string) => ({ buffer, name })),
  },
}));

describe('storage module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listBuckets', () => {
    it('should return all buckets with pagination', async () => {
      const clients = createMockClients({ buckets: mockBuckets });

      const result = await listBuckets(clients);

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('Avatars');
      expect(result[1].name).toBe('Documents');
    });

    it('should handle empty bucket list', async () => {
      const clients = createMockClients({ buckets: [] });

      const result = await listBuckets(clients);

      expect(result).toHaveLength(0);
    });

    it('should handle pagination with many buckets', async () => {
      const clients = createMockClients();
      const manyBuckets = Array.from({ length: 150 }, (_, i) => ({
        ...mockBucket1,
        $id: `bucket-${i}`,
        name: `Bucket ${i}`,
      }));

      let callCount = 0;
      (clients.storage.listBuckets as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const start = callCount * 100;
        const batch = manyBuckets.slice(start, start + 100);
        callCount++;
        return Promise.resolve({ buckets: batch, total: 150 });
      });

      const result = await listBuckets(clients);

      expect(result).toHaveLength(150);
      expect(clients.storage.listBuckets).toHaveBeenCalledTimes(2);
    });
  });

  describe('listFiles', () => {
    it('should return all files for bucket', async () => {
      const filesMap = new Map([['bucket-001', mockFiles]]);
      const clients = createMockClients({ files: filesMap });

      const result = await listFiles(clients, 'bucket-001');

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe('avatar.png');
      expect(result[1].name).toBe('profile.jpg');
    });

    it('should paginate correctly', async () => {
      const clients = createMockClients();
      const manyFiles = createMockFileList(250, 'bucket-001');

      let callCount = 0;
      (clients.storage.listFiles as ReturnType<typeof vi.fn>).mockImplementation(() => {
        const start = callCount * 100;
        const batch = manyFiles.slice(start, start + 100);
        callCount++;
        return Promise.resolve({ files: batch, total: 250 });
      });

      const result = await listFiles(clients, 'bucket-001');

      expect(result).toHaveLength(250);
      expect(clients.storage.listFiles).toHaveBeenCalledTimes(3);
    });

    it('should call onProgress callback', async () => {
      const filesMap = new Map([['bucket-001', mockFiles]]);
      const clients = createMockClients({ files: filesMap });
      const onProgress = vi.fn();

      await listFiles(clients, 'bucket-001', onProgress);

      expect(onProgress).toHaveBeenCalledWith(2);
    });

    it('should handle empty bucket', async () => {
      const clients = createMockClients({ files: new Map() });

      const result = await listFiles(clients, 'bucket-001');

      expect(result).toHaveLength(0);
    });
  });

  describe('getFileCount', () => {
    it('should return total without fetching all files', async () => {
      const clients = createMockClients();
      (clients.storage.listFiles as ReturnType<typeof vi.fn>).mockResolvedValue({
        files: [mockFile1],
        total: 500,
      });

      const result = await getFileCount(clients, 'bucket-001');

      expect(result).toBe(500);
    });
  });

  describe('downloadFile', () => {
    it('should return file content as Buffer', async () => {
      const clients = createMockClients();
      const fileContent = new ArrayBuffer(1024);
      (clients.storage.getFileDownload as ReturnType<typeof vi.fn>).mockResolvedValue(fileContent);

      const result = await downloadFile(clients, 'bucket-001', 'file-001');

      expect(result).toBeInstanceOf(Buffer);
      expect(result.length).toBe(1024);
    });

    it('should handle large files', async () => {
      const clients = createMockClients();
      const largeContent = new ArrayBuffer(10 * 1024 * 1024); // 10MB
      (clients.storage.getFileDownload as ReturnType<typeof vi.fn>).mockResolvedValue(largeContent);

      const result = await downloadFile(clients, 'bucket-001', 'file-001');

      expect(result.length).toBe(10 * 1024 * 1024);
    });
  });

  describe('createBucket', () => {
    it('should create bucket with all settings', async () => {
      const clients = createMockClients();

      await createBucket(
        clients,
        'bucket-001',
        'Test Bucket',
        ['read("any")'],
        true,
        true,
        10485760,
        ['jpg', 'png'],
        'gzip',
        true,
        true
      );

      expect(clients.storage.createBucket).toHaveBeenCalledWith(
        'bucket-001',
        'Test Bucket',
        ['read("any")'],
        true,
        true,
        10485760,
        ['jpg', 'png'],
        expect.anything(), // Compression enum
        true,
        true
      );
    });
  });

  describe('uploadFile', () => {
    it('should upload file with InputFile.fromBuffer', async () => {
      const clients = createMockClients();
      const fileData = Buffer.from('test content');

      await uploadFile(clients, 'bucket-001', 'file-001', 'test.txt', fileData, ['read("any")']);

      expect(clients.storage.createFile).toHaveBeenCalledWith(
        'bucket-001',
        'file-001',
        expect.objectContaining({ name: 'test.txt' }),
        ['read("any")']
      );
    });

    it('should set correct permissions', async () => {
      const clients = createMockClients();
      const fileData = Buffer.from('test content');
      const permissions = ['read("any")', 'write("users")'];

      await uploadFile(clients, 'bucket-001', 'file-001', 'test.txt', fileData, permissions);

      expect(clients.storage.createFile).toHaveBeenCalledWith(
        'bucket-001',
        'file-001',
        expect.anything(),
        permissions
      );
    });
  });

  describe('getFile', () => {
    it('should return file info by ID', async () => {
      const filesMap = new Map([['bucket-001', mockFiles]]);
      const clients = createMockClients({ files: filesMap });

      const result = await getFile(clients, 'bucket-001', 'file-001');

      expect(result).toBeDefined();
      expect(result?.name).toBe('avatar.png');
    });

    it('should return null for non-existent file', async () => {
      const clients = createMockClients({ files: new Map() });
      (clients.storage.getFile as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('File not found')
      );

      const result = await getFile(clients, 'bucket-001', 'non-existent');

      expect(result).toBeNull();
    });
  });
});
