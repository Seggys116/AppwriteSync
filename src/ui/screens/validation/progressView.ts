/**
 * Validation Progress Screen
 *
 * Shows real-time progress during the validation operation.
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { ValidationConfig, ValidationResult, ValidationProgress } from '../../../validation/types.js';
import { ValidationOrchestrator } from '../../../validation/orchestrator.js';

export interface ValidationProgressResult {
  success: boolean;
  result?: ValidationResult;
  aborted?: boolean;
}

/**
 * Format duration in human readable form
 */
function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);

  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  } else {
    return `${seconds}s`;
  }
}

/**
 * Show validation progress screen
 */
export async function showValidationProgress(
  screen: blessed.Widgets.Screen,
  config: ValidationConfig
): Promise<ValidationProgressResult> {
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
      label: ' Validation in Progress ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Phase indicator
    const phaseBox = blessed.box({
      parent: container,
      top: 1,
      left: 1,
      width: '98%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
      },
      label: ' Current Phase ',
      content: '{gray-fg}Initializing...{/gray-fg}',
      tags: true,
    });

    // Current resource box
    const resourceBox = blessed.box({
      parent: container,
      top: 7,
      left: 1,
      width: '98%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success } as any,
      },
      label: ' Current Resource ',
      content: '{gray-fg}Waiting...{/gray-fg}',
      tags: true,
    });

    // Log box
    const logBox = blessed.log({
      parent: container,
      label: ' Validation Log ',
      top: 13,
      left: 1,
      width: '98%',
      height: 14,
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
      content: '{gray-fg}Starting validation...{/gray-fg}',
      tags: true,
    });

    // Buttons
    const abortBtn = createButton(container, 'Abort', theme.error, { bottom: 1, left: 2 });
    const closeBtn = createButton(container, 'Close', theme.muted, { bottom: 1, right: 2 });
    closeBtn.hide();

    let aborted = false;
    let validationResult: ValidationResult | null = null;
    const startTime = Date.now();

    // Progress callback
    const onProgress = (event: ValidationProgress) => {
      // Update phase box
      const phaseLabel =
        event.phase === 'connecting' ? 'Connecting to databases...' :
        event.phase === 'reading' ? 'Reading data...' :
        event.phase === 'comparing' ? 'Comparing records...' :
        'Complete';

      const phaseIcon =
        event.phase === 'connecting' ? '{cyan-fg}[CONNECT]{/cyan-fg}' :
        event.phase === 'reading' ? '{yellow-fg}[READ]{/yellow-fg}' :
        event.phase === 'comparing' ? '{green-fg}[COMPARE]{/green-fg}' :
        '{green-fg}[DONE]{/green-fg}';

      phaseBox.setContent(
        `${phaseIcon} ${phaseLabel}\n` +
        `{gray-fg}${event.message}{/gray-fg}`
      );

      // Update resource box
      if (event.resource) {
        resourceBox.setContent(
          `{cyan-fg}${event.resource}{/cyan-fg}\n` +
          `{gray-fg}${event.message}{/gray-fg}`
        );
      }

      // Add to log
      logBox.log(`{gray-fg}[${event.phase}]{/gray-fg} ${event.message}`);

      // Update status
      const elapsed = Date.now() - startTime;
      statusBox.setContent(`{gray-fg}Elapsed: ${formatDuration(elapsed)} | ${event.resource}: ${event.message}{/gray-fg}`);

      screen.render();
    };

    // Show completion
    const showCompletion = (result: ValidationResult) => {
      const statusColor = result.success ? 'green' : 'yellow';
      const statusText = result.success ? 'VALIDATION COMPLETE - ALL MATCH' : 'VALIDATION COMPLETE - DIFFERENCES FOUND';

      phaseBox.setContent(
        `{${statusColor}-fg}{bold}${statusText}{/bold}{/${statusColor}-fg}\n` +
        `{gray-fg}Duration: ${formatDuration(result.duration)}{/gray-fg}`
      );

      resourceBox.setContent(
        `{bold}Summary:{/bold}\n` +
        `Matching: ${result.summary.totalMatching} | ` +
        `Different: ${result.summary.totalDifferent} | ` +
        `Source Only: ${result.summary.totalSourceOnly} | ` +
        `Dest Only: ${result.summary.totalDestOnly}`
      );

      abortBtn.hide();
      closeBtn.show();
      closeBtn.focus();

      screen.render();
    };

    // Abort handler
    abortBtn.on('press', () => {
      aborted = true;
      statusBox.setContent('{red-fg}Aborting validation...{/red-fg}');
      logBox.log('{red-fg}[ABORT] Validation aborted by user{/red-fg}');
      screen.render();
    });

    // Close handler
    closeBtn.on('press', () => {
      cleanup();
      resolve({
        success: validationResult?.success || false,
        result: validationResult || undefined,
        aborted,
      });
    });

    // Escape handler
    const escapeHandler = () => {
      if (validationResult) {
        cleanup();
        resolve({
          success: validationResult.success,
          result: validationResult,
          aborted,
        });
      }
    };

    screen.key(['escape'], escapeHandler);

    const cleanup = () => {
      screen.unkey('escape', escapeHandler);
      while (screen.children.length > 0) {
        screen.children[0].destroy();
      }
      screen.render();
    };

    // Focus abort button initially
    abortBtn.focus();
    screen.render();

    // Start the validation
    const orchestrator = new ValidationOrchestrator(config, onProgress);

    orchestrator.execute().then((result) => {
      validationResult = result;
      showCompletion(result);
    }).catch((error) => {
      // Create error result
      const errorResult: ValidationResult = {
        success: false,
        resources: [],
        summary: {
          totalSourceRecords: 0,
          totalDestRecords: 0,
          totalMatching: 0,
          totalDifferent: 0,
          totalSourceOnly: 0,
          totalDestOnly: 0,
        },
        integrityChecks: [],
        duration: Date.now() - startTime,
      };
      validationResult = errorResult;

      phaseBox.setContent(
        `{red-fg}{bold}VALIDATION FAILED{/bold}{/red-fg}\n` +
        `{red-fg}${error instanceof Error ? error.message : String(error)}{/red-fg}`
      );

      logBox.log(`{red-fg}[ERROR] ${error instanceof Error ? error.message : String(error)}{/red-fg}`);

      abortBtn.hide();
      closeBtn.show();
      closeBtn.focus();
      screen.render();
    });
  });
}
