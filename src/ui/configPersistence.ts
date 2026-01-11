/**
 * Config Persistence
 *
 * Saves and loads connection configurations to ~/.appwrite-sync/config.json
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { InstanceConfig } from '../transfer/types.js';

export interface SavedConfigs {
  source?: InstanceConfig;
  destination?: InstanceConfig;
  lastUsed?: string;
}

const CONFIG_DIR = path.join(os.homedir(), '.appwrite-sync');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

/**
 * Ensure config directory exists
 */
function ensureConfigDir(): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/**
 * Load saved configurations
 */
export function loadSavedConfigs(): SavedConfigs {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const data = fs.readFileSync(CONFIG_FILE, 'utf-8');
      return JSON.parse(data) as SavedConfigs;
    }
  } catch (err) {
    // Ignore errors, return empty config
  }
  return {};
}

/**
 * Save configurations
 */
export function saveConfigs(configs: SavedConfigs): void {
  try {
    ensureConfigDir();
    configs.lastUsed = new Date().toISOString();
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(configs, null, 2), 'utf-8');
  } catch (err) {
    // Silently fail - not critical
  }
}

/**
 * Clear saved configurations
 */
export function clearSavedConfigs(): void {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      fs.unlinkSync(CONFIG_FILE);
    }
  } catch (err) {
    // Ignore errors
  }
}
