import blessed from 'blessed';
import { theme } from '../theme.js';
import { proxyManager } from '../../proxy/ProxyManager.js';
import { proxyLogger } from '../../proxy/logger.js';

export async function showProxyLogs(screen: blessed.Widgets.Screen): Promise<void> {
  return new Promise((resolve) => {
    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    // Title
    blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: 80,
      height: 3,
      content: '{center}{bold}{cyan-fg}PROXY REQUEST LOGS{/cyan-fg}{/bold}{/center}',
      tags: true,
    });

    // Logs list
    const logsList = blessed.list({
      parent: screen,
      top: 5,
      left: 'center',
      width: 80,
      height: (screen.height as number) - 10,
      label: ' Logs ',
      border: { type: 'line' },
      tags: true, // Enable color tag rendering
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
        selected: {
          bg: theme.primary,
          fg: 'black',
        },
        item: {
          fg: theme.label,
        },
      },
      keys: true,
      vi: true,
      mouse: true,
      scrollable: true,
      alwaysScroll: true,
      scrollbar: {
        ch: ' ',
        style: {
          bg: 'gray',
        },
      },
    });

    // Initial logs
    updateLogs(logsList);

    // Subscribe to new logs
    const logHandler = () => {
      updateLogs(logsList);
      screen.render();
    };

    proxyLogger.on('log', logHandler);

    // Help text
    blessed.text({
      parent: screen,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}j/k or arrows: scroll | Enter: details | q: back{/gray-fg}',
      tags: true,
    });

    logsList.focus();
    screen.render();

    // Handle log selection (Enter to view details)
    logsList.on('select', async (item, index) => {
      const logs = proxyManager.getLogs(100);
      if (index < logs.length) {
        await showLogDetails(screen, logs[index]);
        // Redraw logs screen after detail view closes
        updateLogs(logsList);
        logsList.focus();
        screen.render();
      }
    });

    // Handle back
    screen.key(['q', 'Q', 'escape'], () => {
      proxyLogger.off('log', logHandler);
      resolve();
    });
  });
}

async function showLogDetails(screen: blessed.Widgets.Screen, log: any): Promise<void> {
  return new Promise((resolve) => {
    // Create overlay box
    const detailBox = blessed.box({
      parent: screen,
      top: 'center',
      left: 'center',
      width: '90%',
      height: '90%',
      border: { type: 'line' },
      label: ' Log Details ',
      tags: true, // Enable color tag rendering
      style: {
        border: { fg: log.status >= 400 ? 'red' : 'cyan' },
        label: { fg: theme.title, bold: true } as any,
      },
      scrollable: true,
      alwaysScroll: true,
      keys: true,
      vi: true,
      mouse: true,
      scrollbar: {
        ch: ' ',
        style: {
          bg: 'gray',
        },
      },
    });

    // Format log details
    const timestamp = formatTime(log.timestamp);
    const statusColor = log.status >= 400 ? 'red' : log.status >= 300 ? 'yellow' : 'green';

    let content = `{bold}Request Details:{/bold}
  Time: ${timestamp}
  Method: {cyan-fg}${log.method}{/cyan-fg}
  Path: {cyan-fg}${log.path}{/cyan-fg}
  Status: {${statusColor}-fg}${log.status}{/${statusColor}-fg}
  Duration: ${log.duration}ms
  Transformations: ${log.transformationCount}

`;

    if (log.requestBody) {
      content += `{bold}Request Body:{/bold}
${JSON.stringify(log.requestBody, null, 2)}

`;
    }

    if (log.responseBody) {
      content += `{bold}Response Body:{/bold}
${JSON.stringify(log.responseBody, null, 2)}

`;
    }

    if (log.error) {
      content += `{bold}{red-fg}Error:{/red-fg}{/bold}
${log.error}

`;
    }

    content += `{gray-fg}Press q or Esc to close{/gray-fg}`;

    detailBox.setContent(content);

    // Help text
    blessed.text({
      parent: screen,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}j/k or arrows: scroll | q/Esc: close{/gray-fg}',
      tags: true,
    });

    detailBox.focus();
    screen.render();

    const closeHandler = () => {
      screen.unkey('q', closeHandler);
      screen.unkey('Q', closeHandler);
      screen.unkey('escape', closeHandler);
      detailBox.destroy();
      screen.render();
      resolve();
    };

    screen.key(['q', 'Q', 'escape'], closeHandler);
  });
}

function updateLogs(logsList: blessed.Widgets.ListElement): void {
  const logs = proxyManager.getLogs(100);

  const logItems = logs.map(log => {
    const timestamp = formatTime(log.timestamp);
    const statusColor = log.status >= 400 ? 'red' : log.status >= 300 ? 'yellow' : 'green';
    const transformInfo = log.transformationCount > 0 ? `, ${log.transformationCount} transforms` : '';

    if (log.error) {
      return `{gray-fg}[${timestamp}]{/gray-fg} ${log.method} ${log.path} → {red-fg}${log.status} ERROR{/red-fg} (${log.duration}ms${transformInfo})`;
    }

    return `{gray-fg}[${timestamp}]{/gray-fg} ${log.method} ${log.path} → {${statusColor}-fg}${log.status}{/${statusColor}-fg} (${log.duration}ms${transformInfo})`;
  });

  logsList.setItems(logItems.length > 0 ? logItems : ['No logs yet']);

  // Auto-scroll to bottom
  logsList.select(logItems.length - 1);
}

function formatTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}
