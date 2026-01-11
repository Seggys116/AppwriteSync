#!/usr/bin/env node

// Allow self-signed certificates for self-hosted Appwrite instances
// Must be set before any imports to take effect
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

import blessed from 'blessed';
import { showMainMenu, MainMenuAction } from './ui/screens/mainMenu.js';
import { showProfileManager, selectSourceAndDestination, showMigrationOptions, MigrationOptions } from './ui/screens/configSetup.js';
import { showDiscoveryScreen } from './ui/screens/discovery.js';
import { showDiffView } from './ui/screens/diffView.js';
import { createSyncProgressScreen } from './ui/screens/syncProgress.js';
import { showProxyMenu } from './ui/screens/proxyMenu.js';
import {
  showConnectionSetup,
  showResourceSelect,
  showTransferProgress,
  showTransferResults,
  showSchemaEditor,
} from './ui/screens/transfer/index.js';
import { discoverSchema } from './transfer/api/discovery.js';
import {
  showValidationResourceSelect,
  showValidationProgress,
  showValidationResults,
} from './ui/screens/validation/index.js';
import type { TransferConfig } from './transfer/types.js';
import type { ValidationConfig } from './validation/types.js';
import { createClient } from './appwrite/client.js';
import { computeDiff } from './sync/diff.js';
import { executeSyncPlan } from './sync/executor.js';
import { setLastUsed, setConfigPath, Profile } from './config/config.js';
import { DiffItem } from './sync/types.js';
import { DocumentInfo, FileInfo } from './appwrite/types.js';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');

function parseArgs(): { help: boolean; version: boolean; config?: string } {
  const args = process.argv.slice(2);
  const result: { help: boolean; version: boolean; config?: string } = {
    help: false,
    version: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--version' || arg === '-v') {
      result.version = true;
    } else if (arg === '--config' || arg === '-c') {
      result.config = args[++i];
    }
  }

  return result;
}

function showHelp(): void {
  console.log(`
AppwriteSync v${pkg.version}

TUI tool for syncing between Appwrite projects.

Usage:
  appwritesync [options]

Options:
  -h, --help           Show this help message
  -v, --version        Show version number
  -c, --config <path>  Path to config file (default: ./config.json)

Examples:
  appwritesync                    Start the TUI
  appwritesync --config my.json   Use custom config file
`);
}

const cliArgs = parseArgs();

if (cliArgs.help) {
  showHelp();
  process.exit(0);
}

if (cliArgs.version) {
  console.log(`AppwriteSync v${pkg.version}`);
  process.exit(0);
}

if (cliArgs.config) {
  setConfigPath(cliArgs.config);
}

const screen = blessed.screen({
  smartCSR: true,
  title: 'Appwrite Sync',
  fullUnicode: true,
});

function exitApp(code = 0) {
  screen.destroy();
  process.stdout.write('\x1b[2J\x1b[H\x1b[?25h');
  if (code === 0) {
    console.log('Goodbye!\n');
  }
  process.exit(code);
}

screen.key(['C-c'], () => {
  exitApp(0);
});

async function main() {
  while (true) {
    const menuResult = await showMainMenu(screen);

    switch (menuResult.action) {
      case 'quit':
        exitApp(0);
        break;

      case 'manage_profiles':
        await showProfileManager(screen);
        break;

      case 'start_sync':
        await runSyncWorkflow();
        break;

      case 'direct_transfer':
        await runDirectTransferWorkflow();
        break;

      case 'validate_projects':
        await runValidationWorkflow();
        break;

      case 'appwrite_proxy':
        await showProxyMenu(screen);
        break;
    }
  }
}

async function runSyncWorkflow() {
  const configResult = await selectSourceAndDestination(screen);
  if (configResult.cancelled || !configResult.source || !configResult.destination) {
    return;
  }

  const sourceProfile = configResult.source;
  const destProfile = configResult.destination;

  const migrationOptions = await showMigrationOptions(screen);
  if (!migrationOptions) {
    return;
  }

  const hasSelection = Object.values(migrationOptions).some(v => v);
  if (!hasSelection) {
    showError(screen, 'Please select at least one item to migrate');
    return;
  }

  const sourceClients = createClient(sourceProfile);
  const destClients = createClient(destProfile);

  const discoveryResult = await showDiscoveryScreen(
    screen,
    sourceClients,
    destClients,
    sourceProfile.name,
    destProfile.name
  );

  if (discoveryResult.cancelled || !discoveryResult.sourceDiscovery || !discoveryResult.destDiscovery) {
    return;
  }

  showLoading(screen, 'Computing differences...');

  let diff;
  try {
    diff = await computeDiff(
      sourceClients,
      destClients,
      discoveryResult.sourceDiscovery,
      discoveryResult.destDiscovery,
      {
        onProgress: (msg) => showLoading(screen, msg),
        onPhase: (phase, current, total) => showLoading(screen, `${phase}: ${current}/${total}`),
      }
    );
  } catch (error) {
    showError(screen, `Failed to compute diff: ${(error as Error).message}`);
    return;
  }

  if (!migrationOptions.databases) {
    diff.databases.toCreate = [];
  }
  if (!migrationOptions.collections) {
    diff.collections.toCreate = [];
  }
  if (!migrationOptions.attributes) {
    diff.attributes.toCreate = [];
  }
  if (!migrationOptions.indexes) {
    diff.indexes.toCreate = [];
  }
  if (!migrationOptions.documents) {
    diff.documents.toCreate = [];
    diff.documents.toUpdate = [];
  }
  if (!migrationOptions.buckets) {
    diff.buckets.toCreate = [];
  }
  if (!migrationOptions.files) {
    diff.files.toCreate = [];
    diff.files.toUpdate = [];
  }

  const diffResult = await showDiffView(screen, diff, migrationOptions);

  if (!diffResult.confirmed) {
    return;
  }

  const progressScreen = createSyncProgressScreen(screen);

  diff.documents.toUpdate = diff.documents.toUpdate.filter(item => {
    const resolution = diffResult.documentResolutions.get(item.id);
    if (resolution === 'overwrite') return true;
    diff.documents.unchanged.push(item);
    return false;
  });

  diff.files.toUpdate = diff.files.toUpdate.filter(item => {
    const resolution = diffResult.fileResolutions.get(item.id);
    if (resolution === 'overwrite') return true;
    diff.files.unchanged.push(item);
    return false;
  });

  const result = await executeSyncPlan(
    sourceClients,
    destClients,
    diff,
    {
      onProgress: progressScreen.updateProgress,
      conflictHandler: {
        handleDocumentConflict: async (item: DiffItem<DocumentInfo>) => {
          return diffResult.documentResolutions.get(item.id) || 'skip';
        },
        handleFileConflict: async (item: DiffItem<FileInfo & { bucketId: string }>) => {
          return diffResult.fileResolutions.get(item.id) || 'skip';
        },
      },
      onError: async (error, context) => {
        progressScreen.setStatus(`{red-fg}Error: ${context} - ${error.message}{/red-fg}`);
        return 'skip';
      },
    }
  );

  setLastUsed(sourceProfile.name, destProfile.name);
  progressScreen.complete(result.success, result.errors);
  await progressScreen.waitForClose();
}

/**
 * Run the direct database transfer workflow
 */
async function runDirectTransferWorkflow() {
  // Step 1: Configure connections (includes project ID)
  const connectionResult = await showConnectionSetup(screen);
  if (connectionResult.cancelled || !connectionResult.source || !connectionResult.destination) {
    return;
  }

  // Project ID comes from connection setup - no need for separate selection
  const sourceProjectId = connectionResult.source.api.projectId;

  // Step 2: Select resources to transfer (pass crypto info for display)
  const resourceResult = await showResourceSelect(screen, sourceProjectId, {
    sourceKey: connectionResult.source.opensslKey,
    destKey: connectionResult.destination.opensslKey,
  });
  if (resourceResult.cancelled || !resourceResult.resources) {
    return;
  }

  // Build crypto config if both source and destination have opensslKey
  const cryptoConfig = connectionResult.source.opensslKey && connectionResult.destination.opensslKey
    ? {
        enabled: true,
        sourceKey: connectionResult.source.opensslKey,
        destKey: connectionResult.destination.opensslKey,
        destVersion: '1',
      }
    : undefined;

  // Step 2.5: Schema Editor - allow attribute modifications before transfer
  // Only show if attributes or documents are being transferred
  let attributeModifications: TransferConfig['attributeModifications'] = undefined;
  if (resourceResult.resources.attributes || resourceResult.resources.documents) {
    // Discover schema from source to show in editor
    showLoading(screen, 'Discovering schema for editor...');
    try {
      const schema = await discoverSchema(
        connectionResult.source.api,
        connectionResult.source.appwriteVersion
      );

      // Show schema editor
      const schemaResult = await showSchemaEditor(screen, schema, sourceProjectId);
      if (schemaResult.cancelled) {
        return;
      }

      // Capture modifications if any were made
      attributeModifications = schemaResult.modifications;
    } catch (error) {
      // If discovery fails, continue without schema editor
      showError(screen, `Schema discovery failed: ${(error as Error).message}. Continuing without schema editor.`);
    }
  }

  // Build transfer config
  const transferConfig: TransferConfig = {
    source: connectionResult.source,
    destination: connectionResult.destination,
    projectId: sourceProjectId,
    resources: resourceResult.resources,
    conflictResolution: resourceResult.conflictResolution || 'skip',
    preserveIds: resourceResult.preserveIds ?? true,
    preserveTimestamps: resourceResult.preserveTimestamps ?? true,
    crypto: cryptoConfig,
    attributeModifications,
  };

  // Step 3: Execute transfer with progress
  const transferResult = await showTransferProgress(screen, transferConfig);

  // Step 4: Show detailed results if transfer completed
  if (transferResult.result) {
    await showTransferResults(screen, transferResult.result);
  }
}

/**
 * Run the project validation workflow
 */
async function runValidationWorkflow() {
  // Step 1: Configure connections (reuse from transfer workflow)
  const connectionResult = await showConnectionSetup(screen);
  if (connectionResult.cancelled || !connectionResult.source || !connectionResult.destination) {
    return;
  }

  const sourceProjectId = connectionResult.source.api.projectId;

  // Step 2: Select resources to validate
  const resourceResult = await showValidationResourceSelect(screen, sourceProjectId);
  if (resourceResult.cancelled || !resourceResult.resources) {
    return;
  }

  // Build validation config
  const validationConfig: ValidationConfig = {
    source: connectionResult.source,
    destination: connectionResult.destination,
    projectId: sourceProjectId,
    resources: resourceResult.resources,
  };

  // Step 3: Execute validation with progress
  const progressResult = await showValidationProgress(screen, validationConfig);

  // Step 4: Show detailed results if validation completed
  if (progressResult.result) {
    await showValidationResults(screen, progressResult.result);
  }
}

function showLoading(screen: blessed.Widgets.Screen, message: string) {
  while (screen.children.length > 0) {
    screen.children[0].destroy();
  }

  blessed.box({
    parent: screen,
    top: 'center',
    left: 'center',
    width: 50,
    height: 5,
    content: `\n  {yellow-fg}${message}{/yellow-fg}`,
    tags: true,
    border: { type: 'line' },
    style: {
      border: { fg: 'yellow' },
    },
  });

  screen.render();
}

function showError(screen: blessed.Widgets.Screen, message: string): Promise<void> {
  return new Promise((resolve) => {
    const msgBox = blessed.message({
      parent: screen,
      top: 'center',
      left: 'center',
      width: '50%',
      height: 7,
      border: { type: 'line' },
      style: {
        border: { fg: 'red' },
      },
    });

    msgBox.error(message, 0, () => resolve());
  });
}

main().catch((error) => {
  screen.destroy();
  process.stdout.write('\x1b[2J\x1b[H\x1b[?25h');
  console.error('Fatal error:', error);
  process.exit(1);
});
