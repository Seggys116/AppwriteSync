/**
 * Validation Results View
 *
 * Displays comprehensive comparison results with:
 * - Summary statistics
 * - Per-resource breakdown
 * - Detailed diff view for individual records
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { ValidationResult, RecordDiff, FieldDiff, ResourceValidationResult, IntegrityCheckResult, IntegrityIssue } from '../../../validation/types.js';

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
 * Format a value for display (truncate long strings/objects)
 */
function formatValue(value: unknown, maxLen = 50): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';

  if (typeof value === 'string') {
    // Check if it looks like encrypted data
    if (value.startsWith('{"data":"') && value.includes('"method"')) {
      return '[encrypted]';
    }
    if (value.length > maxLen) {
      return `"${value.substring(0, maxLen)}..."`;
    }
    return `"${value}"`;
  }

  if (typeof value === 'object') {
    const str = JSON.stringify(value);
    if (str.length > maxLen) {
      return str.substring(0, maxLen) + '...';
    }
    return str;
  }

  return String(value);
}

/**
 * Format a nested diff value (more compact)
 */
function formatNestedValue(value: unknown, maxLen = 25): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';

  if (typeof value === 'string') {
    // Check if it looks like encrypted data
    if (value.startsWith('{"data":"') && value.includes('"method"')) {
      return '[encrypted]';
    }
    if (value.length > maxLen) {
      return `"${value.substring(0, maxLen - 3)}..."`;
    }
    return `"${value}"`;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[${value.length} items]`;
  }

  if (typeof value === 'object') {
    const keys = Object.keys(value as object);
    if (keys.length === 0) return '{}';
    return `{${keys.length} fields}`;
  }

  return String(value);
}

/**
 * Show validation results screen
 */
export async function showValidationResults(
  screen: blessed.Widgets.Screen,
  result: ValidationResult
): Promise<void> {
  return new Promise((resolve) => {
    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const borderColor = result.success ? theme.success : theme.warning;
    const statusText = result.success ? ' Validation Complete - MATCH ' : ' Validation Complete - DIFFERENCES FOUND ';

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

    // Summary section
    const summaryBox = blessed.box({
      parent: container,
      label: ' Summary ',
      top: 1,
      left: 1,
      width: '98%',
      height: 6,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
      },
      tags: true,
      content: formatSummary(result),
    });

    // Resource breakdown list
    const resourceBox = blessed.box({
      parent: container,
      label: ' Resources & Integrity Checks ',
      top: 8,
      left: 1,
      width: '48%',
      height: '55%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
      },
    });

    // Build list items with resources first, then integrity checks
    const listItems: Array<{ type: 'resource' | 'integrity' | 'header'; index: number }> = [];
    const listStrings: string[] = [];

    // Add resources section
    if (result.resources.length > 0) {
      listStrings.push('{cyan-fg}--- Data Resources ---{/cyan-fg}');
      listItems.push({ type: 'header', index: -1 });

      result.resources.forEach((r, idx) => {
        listStrings.push(formatResourceLine(r));
        listItems.push({ type: 'resource', index: idx });
      });
    }

    // Add integrity checks section
    if (result.integrityChecks.length > 0) {
      listStrings.push('{magenta-fg}--- Integrity Checks ---{/magenta-fg}');
      listItems.push({ type: 'header', index: -1 });

      result.integrityChecks.forEach((check, idx) => {
        listStrings.push(formatIntegrityCheckLine(check));
        listItems.push({ type: 'integrity', index: idx });
      });
    }

    const resourceList = blessed.list({
      parent: resourceBox,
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
      items: listStrings,
      tags: true,
    });

    // Differences detail panel
    const diffBox = blessed.box({
      parent: container,
      label: ' Differences ',
      top: 8,
      right: 1,
      width: '48%',
      height: '55%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.warning },
        label: { fg: theme.warning } as any,
      },
    });

    const diffList = blessed.list({
      parent: diffBox,
      top: 0,
      left: 0,
      width: '100%',
      height: '90%',
      keys: true,
      vi: true,
      mouse: true,
      scrollable: true,
      style: {
        selected: { bg: theme.warning, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      items: [],
      tags: true,
    });

    // Detail view for selected difference
    const detailBox = blessed.box({
      parent: container,
      label: ' Field Details ',
      bottom: 4,
      left: 1,
      width: '98%',
      height: 7,
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
        label: { fg: theme.muted } as any,
      },
      tags: true,
      scrollable: true,
      alwaysScroll: true,
      content: '{gray-fg}Select a difference to view field details{/gray-fg}',
    });

    // Track current selections
    let currentResourceIdx = 0;
    let currentDiffs: RecordDiff[] = [];
    let currentIssues: IntegrityIssue[] = [];
    let currentViewMode: 'resource' | 'integrity' = 'resource';

    // Update diff list when resource is selected
    const updateDiffList = () => {
      const selectedIdx = (resourceList as any).selected as number;
      const selectedItem = listItems[selectedIdx];

      // Skip headers
      if (!selectedItem || selectedItem.type === 'header') {
        (diffList as any).setItems(['{gray-fg}Select a resource or check{/gray-fg}']);
        screen.render();
        return;
      }

      if (selectedItem.type === 'resource') {
        currentViewMode = 'resource';
        const resource = result.resources[selectedItem.index];
        currentDiffs = resource.differences;
        currentIssues = [];

        const items = currentDiffs.slice(0, 100).map(d => {
          const statusIcon =
            d.status === 'source_only' ? '{red-fg}[SRC]{/red-fg}' :
            d.status === 'dest_only' ? '{cyan-fg}[DST]{/cyan-fg}' :
            '{yellow-fg}[DIFF]{/yellow-fg}';
          return `${statusIcon} ${d.id}`;
        });

        if (currentDiffs.length > 100) {
          items.push(`{gray-fg}... and ${currentDiffs.length - 100} more{/gray-fg}`);
        }

        if (items.length === 0) {
          items.push('{green-fg}No differences{/green-fg}');
        }

        diffBox.setLabel(' Differences ');
        (diffList as any).setItems(items);

      } else if (selectedItem.type === 'integrity') {
        currentViewMode = 'integrity';
        const check = result.integrityChecks[selectedItem.index];
        currentDiffs = [];
        currentIssues = check.issues;

        const items = currentIssues.slice(0, 100).map(issue => {
          const severityIcon = issue.severity === 'error'
            ? '{red-fg}[ERR]{/red-fg}'
            : '{yellow-fg}[WARN]{/yellow-fg}';
          const typeStr = issue.type.substring(0, 8).padEnd(8);
          return `${severityIcon} ${typeStr} ${issue.recordId}`;
        });

        if (currentIssues.length > 100) {
          items.push(`{gray-fg}... and ${currentIssues.length - 100} more{/gray-fg}`);
        }

        if (items.length === 0) {
          items.push('{green-fg}No issues found{/green-fg}');
        }

        diffBox.setLabel(' Integrity Issues ');
        (diffList as any).setItems(items);
      }

      diffList.select(0);
      updateDetailView();
      screen.render();
    };

    // Update detail view when difference is selected
    const updateDetailView = () => {
      const diffIdx = (diffList as any).selected as number;

      if (currentViewMode === 'resource') {
        const diff = currentDiffs[diffIdx];

        if (!diff) {
          detailBox.setContent('{gray-fg}No difference selected{/gray-fg}');
          return;
        }

        if (diff.status === 'source_only') {
          detailBox.setContent(
            `{red-fg}Record exists only in SOURCE{/red-fg}\n` +
            `ID: ${diff.id}\n` +
            `{gray-fg}This record does not exist in the destination database.{/gray-fg}`
          );
        } else if (diff.status === 'dest_only') {
          detailBox.setContent(
            `{cyan-fg}Record exists only in DESTINATION{/cyan-fg}\n` +
            `ID: ${diff.id}\n` +
            `{gray-fg}This record does not exist in the source database.{/gray-fg}`
          );
        } else if (diff.fields) {
          const fieldLines: string[] = [];

          for (const f of diff.fields.slice(0, 8)) {
            // Check if we have nested diffs for detailed display
            if (f.nestedDiffs && f.nestedDiffs.length > 0) {
              fieldLines.push(`  {yellow-fg}${f.field}{/yellow-fg}:`);
              // Show up to 4 nested diffs per field
              for (const nd of f.nestedDiffs.slice(0, 4)) {
                const icon = nd.type === 'added' ? '{green-fg}+{/green-fg}' :
                            nd.type === 'removed' ? '{red-fg}-{/red-fg}' :
                            nd.type === 'type_changed' ? '{magenta-fg}!{/magenta-fg}' :
                            '{yellow-fg}~{/yellow-fg}';
                const path = nd.path || '(root)';
                if (nd.type === 'added') {
                  fieldLines.push(`    ${icon} {cyan-fg}${path}{/cyan-fg}: ${formatNestedValue(nd.destValue)}`);
                } else if (nd.type === 'removed') {
                  fieldLines.push(`    ${icon} {cyan-fg}${path}{/cyan-fg}: ${formatNestedValue(nd.sourceValue)}`);
                } else {
                  fieldLines.push(`    ${icon} {cyan-fg}${path}{/cyan-fg}: ${formatNestedValue(nd.sourceValue)} -> ${formatNestedValue(nd.destValue)}`);
                }
              }
              if (f.nestedDiffs.length > 4) {
                fieldLines.push(`    {gray-fg}... +${f.nestedDiffs.length - 4} more changes{/gray-fg}`);
              }
            } else {
              // Simple field diff without nested details
              fieldLines.push(`  {yellow-fg}${f.field}{/yellow-fg}: ${formatValue(f.sourceValue, 30)} -> ${formatValue(f.destValue, 30)}`);
            }
          }

          if (diff.fields.length > 8) {
            fieldLines.push(`  {gray-fg}... and ${diff.fields.length - 8} more fields{/gray-fg}`);
          }

          detailBox.setContent(
            `{yellow-fg}Record has ${diff.fields.length} different field(s){/yellow-fg}\n` +
            `ID: ${diff.id}\n` +
            fieldLines.join('\n')
          );
        }
      } else if (currentViewMode === 'integrity') {
        const issue = currentIssues[diffIdx];

        if (!issue) {
          detailBox.setContent('{gray-fg}No issue selected{/gray-fg}');
          return;
        }

        const severityColor = issue.severity === 'error' ? 'red' : 'yellow';
        const typeLabel = formatIssueType(issue.type);

        let content = `{${severityColor}-fg}${issue.severity.toUpperCase()}: ${typeLabel}{/${severityColor}-fg}\n`;
        content += `Resource: ${issue.resource}  |  Record: ${issue.recordId}\n`;
        content += `\n${issue.message}`;

        if (issue.details && Object.keys(issue.details).length > 0) {
          content += '\n\n{gray-fg}Details:{/gray-fg}';
          for (const [key, val] of Object.entries(issue.details)) {
            content += `\n  ${key}: ${formatValue(val, 50)}`;
          }
        }

        detailBox.setContent(content);
      }

      screen.render();
    };

    // Event handlers
    resourceList.on('select item', (_, index) => {
      currentResourceIdx = index;
      updateDiffList();
    });

    diffList.on('select item', () => {
      updateDetailView();
    });

    // Keyboard navigation between lists
    resourceList.key(['right', 'l'], () => {
      if (currentDiffs.length > 0) {
        diffList.focus();
        screen.render();
      }
    });

    diffList.key(['left', 'h'], () => {
      resourceList.focus();
      screen.render();
    });

    // View full record detail with 'v' or enter on diff list
    diffList.key(['v', 'V', 'enter'], () => {
      const diffIdx = (diffList as any).selected as number;
      const diff = currentDiffs[diffIdx];
      if (diff) {
        showRecordDetailModal(screen, diff);
      }
    });

    // Close button
    const closeBtn = createButton(container, 'Close', theme.muted, { bottom: 1, right: 2 });

    // Help text
    blessed.text({
      parent: container,
      bottom: 1,
      left: 2,
      content: '{gray-fg}Arrow keys: navigate | Enter/V: view full diff | Left/Right: switch panels | Esc: close{/gray-fg}',
      tags: true,
    });

    closeBtn.on('press', () => {
      cleanup();
      resolve();
    });

    const escapeHandler = () => {
      cleanup();
      resolve();
    };

    screen.key(['escape'], escapeHandler);

    const cleanup = () => {
      screen.unkey('escape', escapeHandler);
      while (screen.children.length > 0) {
        screen.children[0].destroy();
      }
      screen.render();
    };

    // Initialize
    resourceList.focus();
    if (result.resources.length > 0) {
      updateDiffList();
    }
    screen.render();
  });
}

/**
 * Format summary for display
 */
function formatSummary(result: ValidationResult): string {
  const s = result.summary;
  const statusColor = result.success ? 'green' : 'yellow';
  const statusText = result.success ? 'ALL RECORDS MATCH' : 'DIFFERENCES FOUND';

  // Count integrity issues
  const integrityPassed = result.integrityChecks.filter(c => c.passed).length;
  const integrityFailed = result.integrityChecks.filter(c => !c.passed).length;
  const totalIssues = result.integrityChecks.reduce((sum, c) => sum + c.issues.length, 0);

  let integrityLine = '';
  if (result.integrityChecks.length > 0) {
    const intColor = integrityFailed > 0 ? 'red' : 'green';
    integrityLine = `\n{${intColor}-fg}Integrity:{/${intColor}-fg} ${integrityPassed}/${result.integrityChecks.length} passed`;
    if (totalIssues > 0) {
      integrityLine += ` ({red-fg}${totalIssues} issues{/red-fg})`;
    }
  }

  return (
    `{${statusColor}-fg}{bold}${statusText}{/bold}{/${statusColor}-fg} (${formatDuration(result.duration)})\n\n` +
    `Source Records: ${s.totalSourceRecords}   Dest Records: ${s.totalDestRecords}\n` +
    `{green-fg}Matching:{/green-fg} ${s.totalMatching}   ` +
    `{yellow-fg}Different:{/yellow-fg} ${s.totalDifferent}   ` +
    `{red-fg}Source Only:{/red-fg} ${s.totalSourceOnly}   ` +
    `{cyan-fg}Dest Only:{/cyan-fg} ${s.totalDestOnly}` +
    integrityLine
  );
}

/**
 * Format a resource line for the list
 */
function formatResourceLine(r: ResourceValidationResult): string {
  const isMatch = r.matchingCount === r.sourceCount &&
                  r.sourceCount === r.destCount &&
                  r.differentCount === 0;

  const status = isMatch
    ? '{green-fg}OK{/green-fg}'
    : '{yellow-fg}DIFF{/yellow-fg}';

  // Truncate resource type if too long
  const resourceType = r.resourceType.length > 20
    ? r.resourceType.substring(0, 20) + '...'
    : r.resourceType;

  return `${status} ${resourceType.padEnd(23)} S:${r.sourceCount} D:${r.destCount} ` +
         `M:${r.matchingCount} X:${r.differentCount}`;
}

/**
 * Show a modal with full record detail
 */
function showRecordDetailModal(screen: blessed.Widgets.Screen, diff: RecordDiff): void {
  const modal = blessed.box({
    parent: screen,
    top: 'center',
    left: 'center',
    width: '80%',
    height: '70%',
    label: ` Record Detail: ${diff.id} `,
    border: { type: 'line' },
    style: {
      border: { fg: theme.primary },
      label: { fg: theme.primary, bold: true } as any,
    },
    tags: true,
  });

  let content = '';

  if (diff.status === 'source_only') {
    content = `{red-fg}Record exists only in SOURCE{/red-fg}\n\n`;
    if (diff.sourceRecord) {
      content += `{bold}Source Record:{/bold}\n`;
      content += formatRecordForDisplay(diff.sourceRecord);
    }
  } else if (diff.status === 'dest_only') {
    content = `{cyan-fg}Record exists only in DESTINATION{/cyan-fg}\n\n`;
    if (diff.destRecord) {
      content += `{bold}Destination Record:{/bold}\n`;
      content += formatRecordForDisplay(diff.destRecord);
    }
  } else if (diff.fields) {
    content = `{yellow-fg}Record has ${diff.fields.length} differing field(s){/yellow-fg}\n\n`;
    content += `{bold}Field Differences:{/bold}\n`;
    for (const f of diff.fields) {
      content += `\n{yellow-fg}${f.field}{/yellow-fg}:\n`;

      // Show nested diffs if available for detailed view
      if (f.nestedDiffs && f.nestedDiffs.length > 0) {
        content += `  {gray-fg}Nested changes:{/gray-fg}\n`;
        for (const nd of f.nestedDiffs) {
          const icon = nd.type === 'added' ? '{green-fg}+{/green-fg}' :
                      nd.type === 'removed' ? '{red-fg}-{/red-fg}' :
                      nd.type === 'type_changed' ? '{magenta-fg}!{/magenta-fg}' :
                      '{yellow-fg}~{/yellow-fg}';
          const path = nd.path || '(root)';

          if (nd.type === 'added') {
            content += `    ${icon} {cyan-fg}${path}{/cyan-fg}: ${formatValue(nd.destValue, 60)}\n`;
          } else if (nd.type === 'removed') {
            content += `    ${icon} {cyan-fg}${path}{/cyan-fg}: ${formatValue(nd.sourceValue, 60)}\n`;
          } else {
            content += `    ${icon} {cyan-fg}${path}{/cyan-fg}:\n`;
            content += `        Source: ${formatValue(nd.sourceValue, 60)}\n`;
            content += `        Dest:   ${formatValue(nd.destValue, 60)}\n`;
          }
        }
      } else {
        // Simple diff without nested details
        content += `  Source: ${formatValue(f.sourceValue, 100)}\n`;
        content += `  Dest:   ${formatValue(f.destValue, 100)}\n`;
      }
    }
  }

  const contentBox = blessed.box({
    parent: modal,
    top: 0,
    left: 0,
    width: '100%',
    height: '90%',
    content,
    tags: true,
    scrollable: true,
    alwaysScroll: true,
    scrollbar: {
      ch: ' ',
      style: { bg: theme.muted },
    },
    keys: true,
    vi: true,
  });

  const closeBtn = createButton(modal, 'Close', theme.muted, { bottom: 0, left: 'center' });

  const closeModal = () => {
    modal.destroy();
    screen.render();
  };

  closeBtn.on('press', closeModal);
  contentBox.key(['escape', 'q'], closeModal);
  screen.key(['escape'], closeModal);

  contentBox.focus();
  screen.render();
}

/**
 * Format a record object for display
 */
function formatRecordForDisplay(record: Record<string, unknown>): string {
  const lines: string[] = [];

  for (const [key, value] of Object.entries(record)) {
    // Skip internal/metadata fields
    if (key.startsWith('_') && key !== '_uid') continue;

    const formattedValue = formatValue(value, 80);
    lines.push(`  {cyan-fg}${key}{/cyan-fg}: ${formattedValue}`);
  }

  return lines.join('\n');
}

/**
 * Format an integrity check line for the list
 */
function formatIntegrityCheckLine(check: IntegrityCheckResult): string {
  const status = check.passed
    ? '{green-fg}PASS{/green-fg}'
    : '{red-fg}FAIL{/red-fg}';

  // Truncate check type if too long
  const checkType = check.checkType.length > 20
    ? check.checkType.substring(0, 20) + '...'
    : check.checkType;

  const issueCount = check.issues.length > 0
    ? `{red-fg}${check.issues.length} issues{/red-fg}`
    : '{green-fg}0 issues{/green-fg}';

  return `${status} ${checkType.padEnd(23)} ${issueCount}`;
}

/**
 * Format issue type for display
 */
function formatIssueType(type: string): string {
  switch (type) {
    case 'orphan':
      return 'Orphaned Record';
    case 'missing_reference':
      return 'Missing Reference';
    case 'inconsistent':
      return 'Data Inconsistency';
    case 'encryption_mismatch':
      return 'Encryption Mismatch';
    default:
      return type;
  }
}
