import blessed from 'blessed';
import { theme } from '../theme.js';
import { proxyManager } from '../../proxy/ProxyManager.js';
import { listProxyConfigs, getProxyConfig } from '../../proxy/config.js';
import { showProxyConfig } from './proxyConfig.js';
import { showProxyLogs } from './proxyLogs.js';

type ProxyMenuAction = 'start' | 'stop' | 'configure' | 'logs' | 'back';

export async function showProxyMenu(screen: blessed.Widgets.Screen): Promise<void> {
  while (true) {
    const action = await showProxyMenuScreen(screen);

    switch (action) {
      case 'start':
        await handleStartProxy(screen);
        break;

      case 'stop':
        await handleStopProxy(screen);
        break;

      case 'configure':
        await showProxyConfig(screen);
        break;

      case 'logs':
        await showProxyLogs(screen);
        break;

      case 'back':
        return;
    }
  }
}

function showProxyMenuScreen(screen: blessed.Widgets.Screen): Promise<ProxyMenuAction> {
  return new Promise((resolve) => {
    const status = proxyManager.getStatus();
    const runningConfig = proxyManager.getConfig();
    const savedConfigs = listProxyConfigs();
    const config = runningConfig || (savedConfigs.length > 0 ? savedConfigs[0] : null);

    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    // Title box
    blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: 60,
      height: 5,
      content: `
{center}{bold}{cyan-fg}APPWRITE PROXY{/cyan-fg}{/bold}{/center}
{center}{gray-fg}HTTP proxy with data transformations{/gray-fg}{/center}`,
      tags: true,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
      },
    });

    // Status box
    const statusContent = status.running
      ? `{green-fg}● RUNNING{/green-fg}
  Proxy URL: http://localhost:${status.port}
  Target: ${status.targetProfile}
  Uptime: ${formatUptime(status.uptime || 0)}
  Requests: ${status.requestCount} total, ${status.errorCount} errors`
      : `{yellow-fg}○ STOPPED{/yellow-fg}
  ${config ? `Config: ${config.name}` : 'No configuration loaded'}`;

    blessed.box({
      parent: screen,
      top: 7,
      left: 'center',
      width: 60,
      height: status.running ? 9 : 5,
      label: ' Status ',
      content: statusContent,
      tags: true,
      border: { type: 'line' },
      style: {
        border: { fg: status.running ? 'green' : 'yellow' },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Menu options
    const menuItems: string[] = [];
    const actions: ProxyMenuAction[] = [];

    if (!status.running) {
      menuItems.push('  [1] Start Proxy');
      actions.push('start');
    } else {
      menuItems.push('  [1] Stop Proxy');
      actions.push('stop');
    }

    menuItems.push('  [2] Configure');
    actions.push('configure');

    if (status.running) {
      menuItems.push('  [3] View Logs');
      actions.push('logs');
    }

    menuItems.push('  [q] Back to Main Menu');
    actions.push('back');

    const menuBox = blessed.list({
      parent: screen,
      label: ' Actions ',
      top: status.running ? 17 : 13,
      left: 'center',
      width: 60,
      height: menuItems.length + 2,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
        selected: {
          bg: theme.primary,
          fg: 'black',
          bold: true,
        },
        item: {
          fg: theme.label,
        },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: menuItems,
    });

    // Help text
    blessed.text({
      parent: screen,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Use arrow keys to navigate, Enter to select, q to go back{/gray-fg}',
      tags: true,
    });

    menuBox.focus();
    screen.render();

    // Handle selection
    menuBox.on('select', (_, index) => {
      resolve(actions[index]);
    });

    // Keyboard shortcuts
    screen.key(['1'], () => resolve(actions[0]));
    screen.key(['2'], () => resolve(actions[1]));
    if (status.running) {
      screen.key(['3'], () => resolve(actions[2]));
    }
    screen.key(['q', 'Q'], () => resolve('back'));
  });
}

async function handleStartProxy(screen: blessed.Widgets.Screen): Promise<void> {
  // Try to get running config, otherwise load from saved configs
  let config = proxyManager.getConfig();

  if (!config) {
    const savedConfigs = listProxyConfigs();
    if (savedConfigs.length === 0) {
      await showMessage(screen, 'error', 'No configuration found. Please configure the proxy first.');
      return;
    }
    config = savedConfigs[0]; // Use the first saved config
  }

  try {
    await showMessage(screen, 'loading', 'Starting proxy server...');
    await proxyManager.startProxy(config);
    await showMessage(screen, 'success', `Proxy started on port ${config.proxyPort}`);
  } catch (error) {
    await showMessage(screen, 'error', `Failed to start proxy: ${(error as Error).message}`);
  }
}

async function handleStopProxy(screen: blessed.Widgets.Screen): Promise<void> {
  try {
    await showMessage(screen, 'loading', 'Stopping proxy server...');
    await proxyManager.stopProxy();
    await showMessage(screen, 'success', 'Proxy stopped successfully');
  } catch (error) {
    await showMessage(screen, 'error', `Failed to stop proxy: ${(error as Error).message}`);
  }
}

function showMessage(
  screen: blessed.Widgets.Screen,
  type: 'success' | 'error' | 'loading',
  message: string
): Promise<void> {
  return new Promise((resolve) => {
    const color = type === 'success' ? 'green' : type === 'error' ? 'red' : 'yellow';

    const msgBox = blessed.message({
      parent: screen,
      top: 'center',
      left: 'center',
      width: '50%',
      height: 7,
      border: { type: 'line' },
      style: {
        border: { fg: color },
      },
    });

    if (type === 'loading') {
      msgBox.display(`{${color}-fg}${message}{/${color}-fg}`, () => {});
      setTimeout(() => {
        msgBox.destroy();
        screen.render();
        resolve();
      }, 1000);
    } else {
      msgBox.display(`{${color}-fg}${message}{/${color}-fg}`, () => {
        msgBox.destroy();
        screen.render();
        resolve();
      });
    }
  });
}

function formatUptime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
