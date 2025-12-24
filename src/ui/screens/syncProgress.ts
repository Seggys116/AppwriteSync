import blessed from 'blessed';
import { theme } from '../theme.js';
import { SyncProgress } from '../../sync/types.js';
import { SyncError } from '../../sync/executor.js';

export interface SyncProgressScreen {
  updateProgress: (progress: SyncProgress) => void;
  setStatus: (status: string) => void;
  complete: (success: boolean, errors: SyncError[]) => void;
  waitForClose: () => Promise<void>;
}

export function createSyncProgressScreen(screen: blessed.Widgets.Screen): SyncProgressScreen {
  // Clear all existing children
  while (screen.children.length > 0) {
    screen.children[0].destroy();
  }

  const container = blessed.box({
    parent: screen,
    top: 2,
    left: 'center',
    width: '90%',
    height: '85%',
    label: ' Syncing ',
    border: { type: 'line' },
    style: {
      border: { fg: theme.border },
      label: { fg: theme.title, bold: true },
    },
  });

  // Progress bars container
  const progressContainer = blessed.box({
    parent: container,
    top: 1,
    left: 1,
    width: '98%',
    height: 16,
  });

  const phases = ['Databases', 'Collections', 'Attributes', 'Indexes', 'Documents', 'Buckets', 'Files'];
  const bars: Record<string, { bar: blessed.Widgets.ProgressBarElement; label: blessed.Widgets.TextElement; count: blessed.Widgets.TextElement }> = {};

  phases.forEach((phase, index) => {
    const key = phase.toLowerCase();
    const y = index * 2;

    const label = blessed.text({
      parent: progressContainer,
      content: phase.padEnd(14),
      top: y,
      left: 0,
      style: { fg: theme.label },
    });

    const bar = blessed.progressbar({
      parent: progressContainer,
      top: y,
      left: 16,
      width: '60%',
      height: 1,
      orientation: 'horizontal',
      pch: '\u2588',
      bch: '\u2591',
      style: {
        bar: {
          bg: 'black',
          fg: theme.muted,
        },
      },
      filled: 0,
    });

    const count = blessed.text({
      parent: progressContainer,
      content: '0/0',
      top: y,
      left: '80%',
      style: { fg: theme.muted },
    });

    bars[key] = { bar, label, count };
  });

  // Current operation
  const statusBox = blessed.box({
    parent: container,
    top: 18,
    left: 1,
    width: '98%',
    height: 5,
    label: ' Current Operation ',
    border: { type: 'line' },
    style: {
      border: { fg: theme.muted },
      label: { fg: theme.muted },
    },
    content: 'Initializing...',
    tags: true,
  });

  // Elapsed time
  const timeText = blessed.text({
    parent: container,
    bottom: 9,
    left: 2,
    content: 'Elapsed: 00:00:00',
    style: { fg: theme.muted },
  });

  // Error log - larger and scrollable
  const errorBox = blessed.box({
    parent: container,
    bottom: 1,
    left: 1,
    width: '98%',
    height: 8,
    label: ' Errors (scroll with arrows when focused) ',
    border: { type: 'line' },
    style: {
      border: { fg: theme.error },
      label: { fg: theme.error },
    },
    content: '{gray-fg}No errors{/gray-fg}',
    tags: true,
    scrollable: true,
    alwaysScroll: true,
    keys: true,
    vi: true,
    mouse: true,
  });

  // Help text
  blessed.text({
    parent: container,
    bottom: 0,
    left: 'center',
    content: '{gray-fg}Syncing in progress...{/gray-fg}',
    tags: true,
  });

  screen.render();

  // Timer
  const startTime = Date.now();
  const timerInterval = setInterval(() => {
    const elapsed = Date.now() - startTime;
    const hours = Math.floor(elapsed / 3600000);
    const minutes = Math.floor((elapsed % 3600000) / 60000);
    const seconds = Math.floor((elapsed % 60000) / 1000);
    timeText.setContent(`Elapsed: ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`);
    screen.render();
  }, 1000);

  let closeResolve: () => void;
  const closePromise = new Promise<void>((resolve) => {
    closeResolve = resolve;
  });

  return {
    updateProgress: (progress: SyncProgress) => {
      const key = progress.phase;
      if (bars[key]) {
        const percent = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
        bars[key].bar.setProgress(percent);
        bars[key].bar.style.bar.fg = theme.success;
        bars[key].count.setContent(`${progress.current}/${progress.total}`);
        bars[key].count.style.fg = theme.highlight;
      }
      statusBox.setContent(`{cyan-fg}${progress.phase}:{/cyan-fg} ${progress.currentItem}`);
      screen.render();
    },

    setStatus: (status: string) => {
      statusBox.setContent(status);
      screen.render();
    },

    complete: (success: boolean, errors: SyncError[]) => {
      clearInterval(timerInterval);

      if (success) {
        container.setLabel(' Sync Complete ');
        container.style.border.fg = theme.success;
        statusBox.setContent('{green-fg}Sync completed successfully!{/green-fg}');
      } else {
        container.setLabel(' Sync Completed with Errors ');
        container.style.border.fg = theme.warning;
        statusBox.setContent(`{yellow-fg}Sync completed with ${errors.length} error(s) - review errors below{/yellow-fg}`);
      }

      if (errors.length > 0) {
        // Format detailed error messages
        const errorLines = errors.map((err, idx) => {
          const lines = [
            `{red-fg}[${idx + 1}] ${err.phase.toUpperCase()}: ${err.action} "${err.item}"{/red-fg}`,
            `    {yellow-fg}Error:{/yellow-fg} ${err.error}`,
          ];
          if (err.details) {
            lines.push(`    {gray-fg}Details:{/gray-fg} ${err.details}`);
          }
          return lines.join('\n');
        });
        errorBox.setContent(errorLines.join('\n\n'));
        errorBox.setLabel(` Errors (${errors.length}) - use arrows to scroll `);
      }

      // Update help text
      blessed.text({
        parent: container,
        bottom: 0,
        left: 'center',
        content: '{gray-fg}Press Enter or Esc to continue | Use arrows to scroll errors{/gray-fg}',
        tags: true,
      });

      // Focus error box so user can scroll
      if (errors.length > 0) {
        errorBox.focus();
      }

      screen.key(['enter', 'escape'], () => {
        closeResolve();
      });

      screen.render();
    },

    waitForClose: () => closePromise,
  };
}
