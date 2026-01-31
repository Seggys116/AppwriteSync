/**
 * Transfer Progress Screen
 *
 * Shows multi-phase progress during the transfer operation.
 * Three phases: Schema (API), Data (DB), Files (Storage)
 */

import blessed from 'blessed';
import * as fs from 'fs';
import * as path from 'path';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { TransferConfig, TransferProgress, TransferError } from '../../../transfer/types.js';
import type { TransferResult, TransferDetailedSummary } from '../../../transfer/orchestrator.js';
import { TransferOrchestrator } from '../../../transfer/orchestrator.js';

// Log file path
const LOG_FILE = path.join(process.cwd(), 'transfer.log');

/**
 * File logger for transfer operations
 */
class TransferLogger {
  private stream: fs.WriteStream | null = null;

  start(): void {
    try {
      this.stream = fs.createWriteStream(LOG_FILE, { flags: 'w' });
      this.log('='.repeat(60));
      this.log(`Transfer started at ${new Date().toISOString()}`);
      this.log('='.repeat(60));
    } catch {
      // Ignore file errors
    }
  }

  log(message: string): void {
    if (this.stream) {
      const timestamp = new Date().toISOString();
      // Strip blessed color tags for file output
      const cleanMessage = message.replace(/\{[^}]+\}/g, '');
      this.stream.write(`[${timestamp}] ${cleanMessage}\n`);
    }
  }

  error(phase: string, resource: string, message: string): void {
    this.log(`[ERROR] [${phase}/${resource}] ${message}`);
  }

  close(): void {
    if (this.stream) {
      this.log('='.repeat(60));
      this.log(`Transfer ended at ${new Date().toISOString()}`);
      this.log('='.repeat(60));
      this.stream.end();
      this.stream = null;
    }
  }
}

/**
 * Create an empty details object for error cases
 */
function createEmptyDetails(): TransferDetailedSummary {
  return {
    categories: [],
    projectSettings: { oAuthProviders: [], smtpEnabled: false, services: [], authMethods: [] },
  };
}

// Store original console methods
const originalConsole = {
  log: console.log,
  error: console.error,
  warn: console.warn,
  info: console.info,
  debug: console.debug,
};

/**
 * Suppress console output during TUI mode
 */
function suppressConsole(): void {
  const noop = () => {};
  console.log = noop;
  console.error = noop;
  console.warn = noop;
  console.info = noop;
  console.debug = noop;
}

/**
 * Restore console output
 */
function restoreConsole(): void {
  console.log = originalConsole.log;
  console.error = originalConsole.error;
  console.warn = originalConsole.warn;
  console.info = originalConsole.info;
  console.debug = originalConsole.debug;
}

export interface TransferProgressResult {
  success: boolean;
  result?: TransferResult;
  aborted?: boolean;
}

interface PhaseProgress {
  name: string;
  current: number;
  total: number;
  status: 'pending' | 'running' | 'complete' | 'error';
  message: string;
}

/**
 * Format duration in human readable form
 */
function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  } else if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  } else {
    return `${seconds}s`;
  }
}

/**
 * Create a progress bar string
 */
function createProgressBar(current: number, total: number, width: number): string {
  if (total === 0) return '[' + '-'.repeat(width) + ']';

  const percent = Math.min(current / total, 1);
  const filled = Math.floor(percent * width);
  const empty = width - filled;

  return '[' + '='.repeat(filled) + (filled < width ? '>' : '') + ' '.repeat(Math.max(0, empty - 1)) + ']';
}

/**
 * Show transfer progress screen
 */
export async function showTransferProgress(
  screen: blessed.Widgets.Screen,
  config: TransferConfig
): Promise<TransferProgressResult> {
  return new Promise((resolve) => {
    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const container = blessed.box({
      parent: screen,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      label: ' Transfer in Progress ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Phase progress tracking
    const phases: Record<string, PhaseProgress> = {
      schema: { name: 'Phase 1: Schema (API)', current: 0, total: 0, status: 'pending', message: 'Waiting...' },
      data: { name: 'Phase 2: Data (DB)', current: 0, total: 0, status: 'pending', message: 'Waiting...' },
      storage: { name: 'Phase 3: Files (Storage)', current: 0, total: 0, status: 'pending', message: 'Waiting...' },
    };

    // Phase boxes
    const phase1Box = blessed.box({
      parent: container,
      label: ` ${phases.schema.name} `,
      top: 1,
      left: 1,
      width: '98%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
      },
      tags: true,
    });

    const phase2Box = blessed.box({
      parent: container,
      label: ` ${phases.data.name} `,
      top: 7,
      left: 1,
      width: '98%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success } as any,
      },
      tags: true,
    });

    const phase3Box = blessed.box({
      parent: container,
      label: ` ${phases.storage.name} `,
      top: 13,
      left: 1,
      width: '98%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.warning },
        label: { fg: theme.warning } as any,
      },
      tags: true,
    });

    // Log box
    const logBox = blessed.log({
      parent: container,
      label: ' Transfer Log ',
      top: 19,
      left: 1,
      width: '98%',
      height: '100%-23',
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
        label: { fg: theme.muted } as any,
      },
      scrollable: true,
      alwaysScroll: true,
      scrollbar: {
        ch: ' ',
        style: { bg: theme.muted },
      },
      tags: true,
    });

    // Status line
    const statusBox = blessed.box({
      parent: container,
      bottom: 3,
      left: 1,
      width: '98%',
      height: 1,
      content: '{gray-fg}Starting transfer...{/gray-fg}',
      tags: true,
    });

    // Abort button (only used during transfer)
    const abortBtn = createButton(container, 'Abort Transfer', theme.error, { bottom: 1, left: 2 });

    let aborted = false;
    let isCleanedUp = false;
    let transferResult: TransferResult | null = null;
    const startTime = Date.now();

    // Initialize file logger
    const fileLogger = new TransferLogger();
    fileLogger.start();

    // Update phase display
    const updatePhaseBox = (box: blessed.Widgets.BoxElement, phase: PhaseProgress) => {
      const statusIcon =
        phase.status === 'complete' ? '{green-fg}[DONE]{/green-fg}' :
        phase.status === 'running' ? '{yellow-fg}[RUNNING]{/yellow-fg}' :
        phase.status === 'error' ? '{red-fg}[ERROR]{/red-fg}' :
        '{gray-fg}[PENDING]{/gray-fg}';

      const progressBar = createProgressBar(phase.current, phase.total, 40);
      const percent = phase.total > 0 ? Math.round((phase.current / phase.total) * 100) : 0;

      box.setContent(
        ` ${statusIcon} ${progressBar} ${percent}%\n` +
        ` {gray-fg}${phase.message}{/gray-fg}`
      );
    };

    // Initialize phase displays
    updatePhaseBox(phase1Box, phases.schema);
    updatePhaseBox(phase2Box, phases.data);
    updatePhaseBox(phase3Box, phases.storage);

    // Progress callback
    const onProgress = (event: TransferProgress) => {
      // Don't update UI if already cleaned up
      if (isCleanedUp) return;

      let phase = phases.schema;
      let box = phase1Box;

      if (event.phase === 'data') {
        phase = phases.data;
        box = phase2Box;
      } else if (event.phase === 'storage') {
        phase = phases.storage;
        box = phase3Box;
      }

      phase.current = event.current;
      phase.total = event.total;
      phase.status = 'running';
      phase.message = event.message;

      if (event.current === event.total && event.total > 0) {
        phase.status = 'complete';
      }

      // Always log to file
      fileLogger.log(`[${event.phase}] ${event.message}`);

      try {
        updatePhaseBox(box, phase);
        logBox.log(`{gray-fg}[${event.phase}]{/gray-fg} ${event.message}`);
        const elapsed = Date.now() - startTime;
        statusBox.setContent(`{gray-fg}Elapsed: ${formatDuration(elapsed)} | ${event.phase}: ${event.message}{/gray-fg}`);
        screen.render();
      } catch {
        // UI already destroyed, ignore
      }
    };

    // Error callback
    const onError = async (error: TransferError): Promise<'retry' | 'skip' | 'abort'> => {
      // Always log errors to file
      fileLogger.error(error.phase, error.resource, error.error.message);

      // Don't update UI if already cleaned up
      if (isCleanedUp) return 'skip';

      try {
        logBox.log(`{red-fg}[ERROR]{/red-fg} ${error.phase}/${error.resource}: ${error.error.message}`);

        if (error.phase === 'schema') {
          phases.schema.status = 'error';
          updatePhaseBox(phase1Box, phases.schema);
        } else if (error.phase === 'data') {
          phases.data.status = 'error';
          updatePhaseBox(phase2Box, phases.data);
        } else {
          phases.storage.status = 'error';
          updatePhaseBox(phase3Box, phases.storage);
        }

        screen.render();
      } catch {
        // UI already destroyed, ignore
      }

      // For now, always skip errors and continue
      return 'skip';
    };

    // Abort handler
    abortBtn.on('press', () => {
      aborted = true;
      statusBox.setContent('{red-fg}Aborting transfer...{/red-fg}');
      logBox.log('{red-fg}[ABORT] Transfer aborted by user{/red-fg}');
      screen.render();
    });

    const cleanup = () => {
      if (isCleanedUp) return;
      isCleanedUp = true;
      // Detach children first to prevent render issues during destruction
      const children = [...screen.children];
      for (const child of children) {
        child.detach();
      }
      // Then destroy
      for (const child of children) {
        try {
          child.destroy();
        } catch {
          // Ignore destruction errors
        }
      }
    };

    // Focus abort button initially
    abortBtn.focus();
    screen.render();

    // Start the transfer - suppress console to prevent TUI corruption
    suppressConsole();
    const orchestrator = new TransferOrchestrator(config, onProgress, onError);

    orchestrator.execute().then((result) => {
      restoreConsole();
      transferResult = result;

      // Log final summary to file
      fileLogger.log(`Transfer ${result.success ? 'SUCCEEDED' : 'FAILED'}`);
      fileLogger.log(`Errors: ${result.errors.length}, Warnings: ${result.warnings.length}`);
      for (const err of result.errors) {
        fileLogger.error(err.phase, err.resource, err.error.message);
      }
      fileLogger.close();

      // Resolve immediately - caller will show results screen
      cleanup();
      resolve({
        success: result.success,
        result: result,
        aborted: false,
      });
    }).catch((error) => {
      restoreConsole();
      fileLogger.error('orchestrator', 'fatal', error instanceof Error ? error.message : String(error));
      fileLogger.close();
      // Create error result
      const errorResult: TransferResult = {
        success: false,
        phase1: { databases: 0, collections: 0, attributes: 0, indexes: 0, buckets: 0 },
        phase2: {
          users: 0, sessions: 0, authenticators: 0, identities: 0, tokens: 0,
          targets: 0, challenges: 0, teams: 0, memberships: 0, documents: 0, files: 0,
          functions: 0, sites: 0, variables: 0, stats: 0, schedules: 0, platforms: 0, keys: 0, devKeys: 0,
          webhooks: 0, rules: 0, installations: 0, repositories: 0, messagingProviders: 0,
          projectSettings: 0,
        },
        phase3: { filesTransferred: 0, filesFailed: 0, filesSkipped: 0 },
        errors: [{
          phase: 'schema',
          resource: 'orchestrator',
          error: error instanceof Error ? error : new Error(String(error)),
          canRetry: false,
        }],
        warnings: [],
        duration: Date.now() - startTime,
        details: createEmptyDetails(),
      };
      transferResult = errorResult;

      // Resolve with error result - caller will show results screen
      cleanup();
      resolve({
        success: false,
        result: errorResult,
        aborted: false,
      });
    });
  });
}
