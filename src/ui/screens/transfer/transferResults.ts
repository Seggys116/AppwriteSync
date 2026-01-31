/**
 * Transfer Results Screen
 *
 * Displays comprehensive transfer results with 3-level drill-down:
 * - Level 1: Category list (left panel)
 * - Level 2: Item list within category (right panel)
 * - Level 3: Detail modal for selected item (on Enter)
 *
 * This follows the same pattern as showValidationResults().
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { TransferResult, TransferDetailedSummary } from '../../../transfer/orchestrator.js';
import type { TransferCategoryDetail, ResourceTransferDetail } from '../../../transfer/types.js';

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
 * Format number with commas
 */
function fmt(n: number): string {
  return n.toLocaleString();
}

/**
 * Get phase color
 */
function getPhaseColor(phase: string): string {
  switch (phase) {
    case 'schema': return 'cyan';
    case 'storage': return 'yellow';
    default: return 'green';
  }
}

/**
 * Get status color
 */
function getStatusColor(status: string): string {
  switch (status) {
    case 'success': return 'green';
    case 'failed': return 'red';
    case 'skipped': return 'yellow';
    default: return 'gray';
  }
}

/**
 * Get status icon
 */
function getStatusIcon(status: string): string {
  switch (status) {
    case 'success': return '*';
    case 'failed': return 'X';
    case 'skipped': return '-';
    default: return '?';
  }
}

/**
 * Format category line for the list
 */
function formatCategoryLine(cat: TransferCategoryDetail): string {
  const phaseColor = getPhaseColor(cat.phase);
  const countStr = fmt(cat.total).padStart(6);

  let statusIndicator = '';
  if (cat.failed > 0) {
    statusIndicator = ` {red-fg}[${cat.failed} failed]{/red-fg}`;
  } else if (cat.skipped > 0) {
    statusIndicator = ` {yellow-fg}[${cat.skipped} skipped]{/yellow-fg}`;
  }

  return `{${phaseColor}-fg}${cat.name.padEnd(18)}{/${phaseColor}-fg}${countStr}${statusIndicator}`;
}

/**
 * Format item line for the items list
 */
function formatItemLine(item: ResourceTransferDetail): string {
  const statusColor = getStatusColor(item.status);
  const icon = getStatusIcon(item.status);
  const name = item.name.length > 40 ? item.name.substring(0, 37) + '...' : item.name;
  return `{${statusColor}-fg}${icon}{/${statusColor}-fg} ${name}`;
}

/**
 * Build categories from transfer result
 * Includes categories from result.details.categories plus warnings and errors
 */
function buildDisplayCategories(result: TransferResult): TransferCategoryDetail[] {
  // Start with the pre-built categories that have items
  const categories = result.details.categories.filter(cat => cat.total > 0);

  // Add warnings as a pseudo-category
  if (result.warnings.length > 0) {
    categories.push({
      name: 'Warnings',
      phase: 'data',
      description: 'Transfer warnings encountered',
      total: result.warnings.length,
      successful: 0,
      skipped: result.warnings.length,
      failed: 0,
      items: result.warnings.map((w, i) => ({
        id: `warning-${i}`,
        name: w.length > 80 ? w.substring(0, 77) + '...' : w,
        status: 'skipped' as const,
        details: { message: w },
      })),
    });
  }

  // Add errors as a pseudo-category
  if (result.errors.length > 0) {
    categories.push({
      name: 'Errors',
      phase: 'data',
      description: 'Transfer errors encountered',
      total: result.errors.length,
      successful: 0,
      skipped: 0,
      failed: result.errors.length,
      items: result.errors.map((e, i) => ({
        id: e.resourceId || `error-${i}`,
        name: `[${e.phase}/${e.resource}] ${e.error.message.substring(0, 50)}`,
        status: 'failed' as const,
        details: {
          phase: e.phase,
          resource: e.resource,
          message: e.error.message,
          canRetry: e.canRetry,
        },
        error: e.error.message,
      })),
    });
  }

  return categories;
}

/**
 * Show detail modal for a resource
 */
function showDetailModal(
  screen: blessed.Widgets.Screen,
  item: ResourceTransferDetail,
  categoryName: string
): Promise<void> {
  return new Promise((resolve) => {
    const modal = blessed.box({
      parent: screen,
      top: 'center',
      left: 'center',
      width: '80%',
      height: '80%',
      label: ` ${item.name} `,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary, bold: true } as any,
      },
      tags: true,
      keys: true,
      vi: true,
      scrollable: true,
      alwaysScroll: true,
      scrollbar: {
        ch: ' ',
        style: { bg: theme.muted },
      },
    });

    // Build content
    let content = '';
    const statusColor = getStatusColor(item.status);

    content += `{bold}Resource Details{/bold}\n`;
    content += `{gray-fg}${'─'.repeat(70)}{/gray-fg}\n\n`;

    content += `{cyan-fg}Category:{/cyan-fg}    ${categoryName}\n`;
    content += `{cyan-fg}ID:{/cyan-fg}          ${item.id}\n`;
    content += `{cyan-fg}Name:{/cyan-fg}        ${item.name}\n`;
    content += `{cyan-fg}Status:{/cyan-fg}      {${statusColor}-fg}${item.status.toUpperCase()}{/${statusColor}-fg}\n`;

    if (item.error) {
      content += `\n{red-fg}Error:{/red-fg}\n`;
      content += `  ${item.error}\n`;
    }

    if (item.warnings && item.warnings.length > 0) {
      content += `\n{yellow-fg}Warnings:{/yellow-fg}\n`;
      for (const warning of item.warnings) {
        content += `  - ${warning}\n`;
      }
    }

    // Show all details
    if (Object.keys(item.details).length > 0) {
      content += `\n{cyan-fg}Details:{/cyan-fg}\n`;
      content += `{gray-fg}${'─'.repeat(70)}{/gray-fg}\n`;

      for (const [key, value] of Object.entries(item.details)) {
        const displayValue = value === null ? 'null' :
                            value === true ? 'Yes' :
                            value === false ? 'No' :
                            typeof value === 'string' && value.length > 60
                              ? value.substring(0, 57) + '...'
                              : String(value);
        content += `  {white-fg}${key}:{/white-fg} ${displayValue}\n`;
      }
    }

    content += `\n\n{gray-fg}Press Escape or Enter to close{/gray-fg}`;

    modal.setContent(content);
    modal.focus();

    const closeModal = () => {
      modal.destroy();
      screen.render();
      resolve();
    };

    modal.key(['escape', 'enter', 'q'], closeModal);
    screen.render();
  });
}

/**
 * Show transfer results screen
 */
export async function showTransferResults(
  screen: blessed.Widgets.Screen,
  result: TransferResult
): Promise<void> {
  return new Promise((resolve) => {
    // Clear screen completely
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const borderColor = result.success ? theme.success : theme.error;
    const statusText = result.success ? ' Transfer Complete - SUCCESS ' : ' Transfer Complete - FAILED ';

    const container = blessed.box({
      parent: screen,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      label: statusText,
      border: { type: 'line' },
      style: {
        border: { fg: borderColor },
        label: { fg: borderColor, bold: true } as any,
      },
    });

    // Calculate totals
    const p1 = result.phase1;
    const p2 = result.phase2;
    const p3 = result.phase3;
    const schemaTotal = p1.databases + p1.collections + p1.attributes + p1.indexes + p1.buckets;
    const dataTotal = Object.values(p2).reduce((a, b) => a + b, 0);
    const filesTotal = p3.filesTransferred + p3.filesFailed + p3.filesSkipped;
    const grandTotal = schemaTotal + dataTotal + filesTotal;

    // Check if project settings were transferred and get verification info
    const projectSettingsCategory = result.details.categories.find(cat => cat.name === 'Project Settings');
    const projectSettingsItem = projectSettingsCategory?.items[0];
    const hasProjectSettings = p2.projectSettings > 0 && projectSettingsItem;

    // Extract verification details if available
    let oAuthVerificationStatus = '';
    let smtpVerificationStatus = '';
    if (hasProjectSettings && projectSettingsItem?.details) {
      const d = projectSettingsItem.details;
      // OAuth verification status
      if (d.oAuthWritten) {
        const providerCount = typeof d.oAuthProviderCountWritten === 'number' ? d.oAuthProviderCountWritten : 0;
        if (d.oAuthVerified) {
          oAuthVerificationStatus = `{green-fg}OAuth: ${providerCount} provider(s) - VERIFIED{/green-fg}`;
        } else if (d.oAuthEncrypted) {
          oAuthVerificationStatus = `{yellow-fg}OAuth: encrypted but not verified{/yellow-fg}`;
        } else {
          oAuthVerificationStatus = `{yellow-fg}OAuth: written (unencrypted){/yellow-fg}`;
        }
      } else if (d.oAuthProviders && (d.oAuthProviders as number) > 0) {
        oAuthVerificationStatus = `{red-fg}OAuth: ${d.oAuthProviders} provider(s) NOT written{/red-fg}`;
      }

      // SMTP verification status
      if (d.smtpWritten) {
        if (d.smtpVerified) {
          smtpVerificationStatus = `{green-fg}SMTP: VERIFIED{/green-fg}`;
        } else if (d.smtpEncrypted) {
          smtpVerificationStatus = `{yellow-fg}SMTP: encrypted but not verified{/yellow-fg}`;
        } else {
          smtpVerificationStatus = `{yellow-fg}SMTP: written (unencrypted){/yellow-fg}`;
        }
      } else if (d.smtpEnabled) {
        smtpVerificationStatus = `{red-fg}SMTP: NOT written{/red-fg}`;
      }
    }

    // Summary section - adjust height if we need extra lines for verification
    const needsVerificationLine = oAuthVerificationStatus || smtpVerificationStatus;
    const summaryHeight = needsVerificationLine ? 7 : 6;

    // Summary section
    const summaryBox = blessed.box({
      parent: container,
      label: ' Summary ',
      top: 1,
      left: 1,
      width: '98%',
      height: summaryHeight,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
      },
      tags: true,
    });

    let summaryContent =
      `{${result.success ? 'green' : 'red'}-fg}{bold}${result.success ? 'TRANSFER SUCCESSFUL' : 'TRANSFER FAILED'}{/bold}{/${result.success ? 'green' : 'red'}-fg}  Duration: ${formatDuration(result.duration)}\n\n` +
      `Total Items: {cyan-fg}${fmt(grandTotal)}{/cyan-fg}   ` +
      `Schema: {cyan-fg}${fmt(schemaTotal)}{/cyan-fg}   ` +
      `Data: {green-fg}${fmt(dataTotal)}{/green-fg}   ` +
      `Files: {yellow-fg}${fmt(filesTotal)}{/yellow-fg}\n` +
      `Errors: ${result.errors.length > 0 ? `{red-fg}${result.errors.length}{/red-fg}` : '{green-fg}0{/green-fg}'}   ` +
      `Warnings: ${result.warnings.length > 0 ? `{yellow-fg}${result.warnings.length}{/yellow-fg}` : '{green-fg}0{/green-fg}'}`;

    // Add verification line if we have OAuth/SMTP info
    if (needsVerificationLine) {
      const verificationParts = [oAuthVerificationStatus, smtpVerificationStatus].filter(Boolean);
      summaryContent += `\n${verificationParts.join('   ')}`;
    }

    summaryBox.setContent(summaryContent);

    // Migration reminder box (only shown when project settings were transferred)
    let migrationReminderHeight = 0;
    if (hasProjectSettings) {
      migrationReminderHeight = 4;
      blessed.box({
        parent: container,
        top: summaryHeight + 2,
        left: 1,
        width: '98%',
        height: migrationReminderHeight,
        border: { type: 'line' },
        style: {
          border: { fg: 'yellow' },
        },
        tags: true,
        content:
          `{yellow-fg}{bold}IMPORTANT:{/bold} Run migration on destination to apply settings:{/yellow-fg}\n` +
          `  {white-fg}docker exec appwrite migrate{/white-fg}`,
      });
    }

    // Build categories
    const categories = buildDisplayCategories(result);

    // Calculate dynamic top position for lists based on summary and migration reminder
    const listsTop = summaryHeight + 2 + (hasProjectSettings ? migrationReminderHeight + 1 : 0);
    const listsBottomOffset = hasProjectSettings ? 15 + migrationReminderHeight : 13;

    // Handle empty categories case - show simple message instead of empty lists
    if (categories.length === 0) {
      blessed.box({
        parent: container,
        top: listsTop,
        left: 1,
        width: '98%',
        height: 5,
        border: { type: 'line' },
        style: {
          border: { fg: theme.muted },
        },
        tags: true,
        content: '{gray-fg}No items were transferred. Select resources to transfer on the resource selection screen.{/gray-fg}',
      });

      const safeCleanup = () => {
        const children = [...screen.children];
        for (const child of children) {
          child.detach();
        }
        for (const child of children) {
          try { child.destroy(); } catch { /* ignore */ }
        }
      };

      const closeBtn = createButton(container, 'Close', theme.muted, { bottom: 1, right: 2 });
      closeBtn.on('press', () => {
        safeCleanup();
        resolve();
      });

      screen.key(['escape', 'enter'], () => {
        safeCleanup();
        resolve();
      });

      closeBtn.focus();
      screen.render();
      return;
    }

    // Category list box (left panel)
    const categoryBox = blessed.box({
      parent: container,
      label: ' Categories ',
      top: listsTop,
      left: 1,
      width: '35%',
      height: `100%-${listsBottomOffset}`,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
      },
    });

    const categoryList = blessed.list({
      parent: categoryBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      keys: true,
      vi: true,
      mouse: true,
      scrollable: true,
      style: {
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      items: categories.map(c => formatCategoryLine(c)),
      tags: true,
    });

    // Items list box (right panel - Level 2)
    const itemsBox = blessed.box({
      parent: container,
      label: ' Items ',
      top: listsTop,
      right: 1,
      width: '62%',
      height: `100%-${listsBottomOffset}`,
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success } as any,
      },
    });

    const itemsList = blessed.list({
      parent: itemsBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '100%-2',
      keys: true,
      vi: true,
      mouse: true,
      scrollable: true,
      style: {
        selected: { bg: theme.success, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      items: [],
      tags: true,
    });

    // Item count indicator
    const itemCountBox = blessed.box({
      parent: itemsBox,
      bottom: 0,
      left: 0,
      width: '100%',
      height: 1,
      content: '',
      tags: true,
    });

    // Track current state
    let currentCategoryIdx = 0;
    let currentItems: ResourceTransferDetail[] = [];
    let leftPanelFocused = true;

    // Update items list when category is selected
    const updateItemsList = (categoryIdx: number) => {
      currentCategoryIdx = categoryIdx;
      const category = categories[categoryIdx];
      if (!category) {
        itemsList.setItems([]);
        itemCountBox.setContent('');
        currentItems = [];
        return;
      }

      currentItems = category.items;
      itemsList.setItems(currentItems.map(item => formatItemLine(item)));
      itemsList.select(0);

      // Update box label with category info
      itemsBox.setLabel(` ${category.name} (${fmt(category.total)} items) `);

      // Show status breakdown
      let statusInfo = '';
      if (category.successful > 0) statusInfo += `{green-fg}${category.successful} success{/green-fg} `;
      if (category.skipped > 0) statusInfo += `{yellow-fg}${category.skipped} skipped{/yellow-fg} `;
      if (category.failed > 0) statusInfo += `{red-fg}${category.failed} failed{/red-fg}`;
      itemCountBox.setContent(statusInfo || '{gray-fg}No items{/gray-fg}');

      screen.render();
    };

    // Event handlers
    categoryList.on('select item', (_, index) => {
      updateItemsList(index);
    });

    // Panel focus switching
    const focusLeft = () => {
      leftPanelFocused = true;
      categoryBox.style.border = { fg: theme.primary };
      itemsBox.style.border = { fg: theme.muted };
      categoryList.focus();
      screen.render();
    };

    const focusRight = () => {
      if (currentItems.length === 0) return;
      leftPanelFocused = false;
      categoryBox.style.border = { fg: theme.muted };
      itemsBox.style.border = { fg: theme.primary };
      itemsList.focus();
      screen.render();
    };

    // Keyboard navigation
    categoryList.key(['right', 'l', 'enter'], () => {
      focusRight();
    });

    itemsList.key(['left', 'h', 'escape'], () => {
      focusLeft();
    });

    // Enter on item opens detail modal
    itemsList.key(['enter'], async () => {
      const selectedIdx = (itemsList as any).selected;
      const item = currentItems[selectedIdx];
      if (item) {
        const category = categories[currentCategoryIdx];
        await showDetailModal(screen, item, category?.name || 'Unknown');
        itemsList.focus();
        screen.render();
      }
    });

    // Close button
    const closeBtn = createButton(container, 'Close', theme.muted, { bottom: 1, right: 2 });

    // Help text
    blessed.text({
      parent: container,
      bottom: 1,
      left: 2,
      content: '{gray-fg}Arrows: navigate | Tab/Right: items | Enter: details | Esc: close{/gray-fg}',
      tags: true,
    });

    closeBtn.on('press', () => {
      cleanup();
      resolve();
    });

    const escapeHandler = () => {
      if (!leftPanelFocused) {
        focusLeft();
      } else {
        cleanup();
        resolve();
      }
    };

    screen.key(['escape'], escapeHandler);

    const cleanup = () => {
      screen.unkey('escape', escapeHandler);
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

    // Initialize
    categoryList.focus();
    categoryBox.style.border = { fg: theme.primary };
    if (categories.length > 0) {
      updateItemsList(0);
    }

    screen.render();
  });
}
