import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import { loadConfig, saveConfig, addProfile, deleteProfile, getProfile, setLastUsed } from './config.js';
import { mockOldProfile, mockNewProfile, mockConfig, emptyConfig } from '../test/mocks/fixtures.js';

// Mock fs module
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
}));

describe('config module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('loadConfig', () => {
    it('should return default config when file does not exist', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);

      const config = loadConfig();

      expect(config.profiles).toEqual([]);
      expect(config.lastUsed.source).toBeNull();
      expect(config.lastUsed.destination).toBeNull();
    });

    it('should parse existing config.json correctly', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const config = loadConfig();

      expect(config.profiles).toHaveLength(2);
      expect(config.profiles[0].name).toBe('Source Project');
      expect(config.profiles[1].name).toBe('Destination Project');
      expect(config.lastUsed.source).toBe('Source Project');
      expect(config.lastUsed.destination).toBe('Destination Project');
    });

    it('should handle malformed JSON gracefully', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue('{ invalid json }');

      const config = loadConfig();

      // Should return default config
      expect(config.profiles).toEqual([]);
      expect(config.lastUsed.source).toBeNull();
    });

    it('should merge loaded config with defaults', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      // Config with only profiles, no lastUsed
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify({ profiles: [mockOldProfile] }));

      const config = loadConfig();

      expect(config.profiles).toHaveLength(1);
      expect(config.lastUsed).toBeDefined();
      expect(config.lastUsed.source).toBeNull();
      expect(config.lastUsed.destination).toBeNull();
    });

    it('should handle read errors gracefully', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockImplementation(() => {
        throw new Error('Permission denied');
      });

      const config = loadConfig();

      expect(config.profiles).toEqual([]);
    });
  });

  describe('saveConfig', () => {
    it('should write config to correct location', () => {
      saveConfig(mockConfig);

      expect(fs.writeFileSync).toHaveBeenCalledTimes(1);
      const [path, content] = vi.mocked(fs.writeFileSync).mock.calls[0];
      expect(path).toContain('config.json');
      expect(JSON.parse(content as string)).toEqual(mockConfig);
    });

    it('should set secure file permissions (0o600)', () => {
      saveConfig(mockConfig);

      const [, , options] = vi.mocked(fs.writeFileSync).mock.calls[0];
      expect(options).toEqual({ mode: 0o600 });
    });

    it('should format JSON with 2-space indentation', () => {
      saveConfig(mockConfig);

      const [, content] = vi.mocked(fs.writeFileSync).mock.calls[0];
      expect(content).toBe(JSON.stringify(mockConfig, null, 2));
    });
  });

  describe('addProfile', () => {
    it('should add new profile to config', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(emptyConfig));

      const result = addProfile(mockOldProfile);

      expect(result.profiles).toHaveLength(1);
      expect(result.profiles[0]).toEqual(mockOldProfile);
      expect(fs.writeFileSync).toHaveBeenCalled();
    });

    it('should update existing profile with same name', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify({ ...emptyConfig, profiles: [mockOldProfile] })
      );

      const updatedProfile = { ...mockOldProfile, endpoint: 'https://updated.appwrite.io/v1' };
      const result = addProfile(updatedProfile);

      expect(result.profiles).toHaveLength(1);
      expect(result.profiles[0].endpoint).toBe('https://updated.appwrite.io/v1');
    });

    it('should preserve other profiles when adding new one', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify({ ...emptyConfig, profiles: [mockOldProfile] })
      );

      const result = addProfile(mockNewProfile);

      expect(result.profiles).toHaveLength(2);
      expect(result.profiles[0]).toEqual(mockOldProfile);
      expect(result.profiles[1]).toEqual(mockNewProfile);
    });
  });

  describe('deleteProfile', () => {
    it('should remove profile by name', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const result = deleteProfile('Source Project');

      expect(result.profiles).toHaveLength(1);
      expect(result.profiles.find((p) => p.name === 'Source Project')).toBeUndefined();
    });

    it('should clear lastUsed.source if deleted profile was source', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const result = deleteProfile('Source Project');

      expect(result.lastUsed.source).toBeNull();
      expect(result.lastUsed.destination).toBe('Destination Project');
    });

    it('should clear lastUsed.destination if deleted profile was destination', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const result = deleteProfile('Destination Project');

      expect(result.lastUsed.source).toBe('Source Project');
      expect(result.lastUsed.destination).toBeNull();
    });

    it('should handle non-existent profile gracefully', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const result = deleteProfile('Non Existent');

      expect(result.profiles).toHaveLength(2);
    });

    it('should persist changes to disk', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      deleteProfile('Source Project');

      expect(fs.writeFileSync).toHaveBeenCalled();
    });
  });

  describe('getProfile', () => {
    it('should return profile by name', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const profile = getProfile('Source Project');

      expect(profile).toBeDefined();
      expect(profile?.name).toBe('Source Project');
      expect(profile?.version).toBe('old');
    });

    it('should return undefined for non-existent profile', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const profile = getProfile('Non Existent');

      expect(profile).toBeUndefined();
    });

    it('should be case-sensitive when matching names', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      const profile = getProfile('source project'); // lowercase

      expect(profile).toBeUndefined();
    });
  });

  describe('setLastUsed', () => {
    it('should update lastUsed source and destination', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(emptyConfig));

      setLastUsed('New Source', 'New Destination');

      const [, content] = vi.mocked(fs.writeFileSync).mock.calls[0];
      const savedConfig = JSON.parse(content as string);

      expect(savedConfig.lastUsed.source).toBe('New Source');
      expect(savedConfig.lastUsed.destination).toBe('New Destination');
    });

    it('should persist changes to disk', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      setLastUsed('A', 'B');

      expect(fs.writeFileSync).toHaveBeenCalled();
    });

    it('should preserve existing profiles', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(mockConfig));

      setLastUsed('New Source', 'New Dest');

      const [, content] = vi.mocked(fs.writeFileSync).mock.calls[0];
      const savedConfig = JSON.parse(content as string);

      expect(savedConfig.profiles).toHaveLength(2);
    });
  });
});
