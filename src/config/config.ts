import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import type { ProxyConfig } from '../proxy/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let CONFIG_PATH = path.join(__dirname, '../../config.json');

export function setConfigPath(customPath: string): void {
  CONFIG_PATH = path.resolve(customPath);
}

export function getConfigPath(): string {
  return CONFIG_PATH;
}

export interface Profile {
  name: string;
  endpoint: string;
  projectId: string;
  apiKey: string;
  version: 'old' | 'new';  // old = v17.2.0, new = latest
}

export interface Config {
  profiles: Profile[];
  lastUsed: {
    source: string | null;
    destination: string | null;
  };
  proxyConfigs?: ProxyConfig[];
}

const defaultConfig: Config = {
  profiles: [],
  lastUsed: {
    source: null,
    destination: null,
  },
  proxyConfigs: [],
};

export function loadConfig(): Config {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = fs.readFileSync(CONFIG_PATH, 'utf-8');
      return { ...defaultConfig, ...JSON.parse(data) };
    }
  } catch (error) {
    // If config is corrupted, return default
  }
  return { ...defaultConfig };
}

export function saveConfig(config: Config): void {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), {
    mode: 0o600,  // Secure permissions - only owner can read/write
  });
}

export function addProfile(profile: Profile): Config {
  const config = loadConfig();
  const existingIndex = config.profiles.findIndex(p => p.name === profile.name);
  if (existingIndex >= 0) {
    config.profiles[existingIndex] = profile;
  } else {
    config.profiles.push(profile);
  }
  saveConfig(config);
  return config;
}

export function deleteProfile(name: string): Config {
  const config = loadConfig();
  config.profiles = config.profiles.filter(p => p.name !== name);
  if (config.lastUsed.source === name) config.lastUsed.source = null;
  if (config.lastUsed.destination === name) config.lastUsed.destination = null;
  saveConfig(config);
  return config;
}

export function getProfile(name: string): Profile | undefined {
  const config = loadConfig();
  return config.profiles.find(p => p.name === name);
}

export function setLastUsed(source: string, destination: string): void {
  const config = loadConfig();
  config.lastUsed = { source, destination };
  saveConfig(config);
}
