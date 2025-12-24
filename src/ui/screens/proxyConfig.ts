import blessed from 'blessed';
import { theme } from '../theme.js';
import { loadConfig, Profile } from '../../config/config.js';
import { createDefaultProxyConfig, saveProxyConfig } from '../../proxy/config.js';

export async function showProxyConfig(screen: blessed.Widgets.Screen): Promise<void> {
  const profiles = loadConfig().profiles;

  if (profiles.length === 0) {
    await showMessage(screen, 'error', 'No profiles found. Please create a profile first.');
    return;
  }

  const result = await showConfigForm(screen, profiles);

  if (result) {
    const proxyConfig = createDefaultProxyConfig(
      result.name,
      result.targetProfile,
      result.port
    );

    saveProxyConfig(proxyConfig);

    await showMessage(screen, 'success', 'Proxy configuration saved. Use "Start Proxy" to run it.');
  }
}

interface ConfigFormResult {
  name: string;
  targetProfile: string;
  port: number;
}

function showConfigForm(
  screen: blessed.Widgets.Screen,
  profiles: Profile[]
): Promise<ConfigFormResult | null> {
  return new Promise((resolve) => {
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    // Title
    blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: 70,
      height: 3,
      content: '{center}{bold}{cyan-fg}PROXY CONFIGURATION{/cyan-fg}{/bold}{/center}',
      tags: true,
    });

    // Form container
    const formBox = blessed.box({
      parent: screen,
      top: 5,
      left: 'center',
      width: 70,
      height: 20,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
      },
    });

    // Proxy name label
    blessed.text({
      parent: formBox,
      top: 1,
      left: 2,
      content: 'Proxy Name:',
      style: { fg: theme.label },
    });

    // Proxy name input
    const nameInput = blessed.textbox({
      parent: formBox,
      top: 2,
      left: 2,
      width: 50,
      height: 3,
      border: { type: 'line' },
      inputOnFocus: true,
      value: 'My Proxy',
      style: {
        fg: 'white',
        border: { fg: theme.border },
        focus: {
          border: { fg: theme.primary },
        },
      },
    });

    // Target profile label
    blessed.text({
      parent: formBox,
      top: 6,
      left: 2,
      content: 'Target Profile (server to proxy):',
      style: { fg: theme.label },
    });

    // Target profile list
    const profileList = blessed.list({
      parent: formBox,
      top: 7,
      left: 2,
      width: 50,
      height: 5,
      border: { type: 'line' },
      items: profiles.map(p => `${p.name} (${p.version === 'new' ? 'v21+' : 'v17.2.0'})`),
      keys: true,
      vi: true,
      mouse: true,
      style: {
        border: { fg: theme.border },
        selected: {
          bg: theme.primary,
          fg: 'black',
        },
        item: {
          fg: theme.label,
        },
        focus: {
          border: { fg: theme.primary },
        },
      },
    });

    // Port label
    blessed.text({
      parent: formBox,
      top: 13,
      left: 2,
      content: 'Proxy Port:',
      style: { fg: theme.label },
    });

    // Port input
    const portInput = blessed.textbox({
      parent: formBox,
      top: 14,
      left: 2,
      width: 15,
      height: 3,
      border: { type: 'line' },
      inputOnFocus: true,
      value: '8080',
      style: {
        fg: 'white',
        border: { fg: theme.border },
        focus: {
          border: { fg: theme.primary },
        },
      },
    });

    // Save button
    const saveButton = blessed.button({
      parent: formBox,
      bottom: 0,
      left: 2,
      width: 12,
      height: 1,
      content: '[ Save ]',
      align: 'center',
      keys: true,
      mouse: true,
      style: {
        fg: 'green',
        focus: {
          bg: 'green',
          fg: 'black',
        },
      },
    });

    // Cancel button
    const cancelButton = blessed.button({
      parent: formBox,
      bottom: 0,
      left: 16,
      width: 14,
      height: 1,
      content: '[ Cancel ]',
      align: 'center',
      keys: true,
      mouse: true,
      style: {
        fg: 'red',
        focus: {
          bg: 'red',
          fg: 'black',
        },
      },
    });

    // Help text
    blessed.text({
      parent: screen,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab: next field | Enter: save | Esc: cancel{/gray-fg}',
      tags: true,
    });

    // Form elements for tab navigation
    const formElements = [nameInput, profileList, portInput, saveButton, cancelButton];
    let formFocusIndex = 0;

    const cleanup = () => {
      screen.unkey('tab', tabHandler);
      screen.unkey('S-tab', shiftTabHandler);
      screen.unkey('escape', escapeHandler);
      formBox.destroy();
      screen.render();
    };

    const tabHandler = () => {
      if (!formBox.parent) return;
      formFocusIndex = (formFocusIndex + 1) % formElements.length;
      formElements[formFocusIndex].focus();
      screen.render();
    };

    const shiftTabHandler = () => {
      if (!formBox.parent) return;
      formFocusIndex = (formFocusIndex - 1 + formElements.length) % formElements.length;
      formElements[formFocusIndex].focus();
      screen.render();
    };

    const escapeHandler = () => {
      cleanup();
      resolve(null);
    };

    const doSave = () => {
      const port = parseInt(portInput.getValue());
      if (isNaN(port) || port < 1 || port > 65535) {
        showMessage(screen, 'error', 'Invalid port number (1-65535)').then(() => {
          showConfigForm(screen, profiles).then(resolve);
        });
        return;
      }

      const selectedIndex = (profileList as any).selected || 0;
      cleanup();
      resolve({
        name: nameInput.getValue(),
        targetProfile: profiles[selectedIndex].name,
        port,
      });
    };

    // Handle save
    saveButton.on('press', doSave);

    // Handle cancel
    cancelButton.on('press', () => {
      cleanup();
      resolve(null);
    });

    // Register global key handlers
    screen.key(['tab'], tabHandler);
    screen.key(['S-tab'], shiftTabHandler);
    screen.key(['escape'], escapeHandler);

    // Add tab handlers to textboxes to exit input mode
    nameInput.key(['tab'], () => {
      nameInput.cancel();
      formFocusIndex = 1;
      formElements[formFocusIndex].focus();
      screen.render();
    });

    nameInput.key(['S-tab'], () => {
      nameInput.cancel();
      formFocusIndex = 4;
      formElements[formFocusIndex].focus();
      screen.render();
    });

    nameInput.key(['enter'], () => {
      nameInput.cancel();
      formFocusIndex = 1;
      formElements[formFocusIndex].focus();
      screen.render();
    });

    portInput.key(['tab'], () => {
      portInput.cancel();
      formFocusIndex = 3;
      formElements[formFocusIndex].focus();
      screen.render();
    });

    portInput.key(['S-tab'], () => {
      portInput.cancel();
      formFocusIndex = 1;
      formElements[formFocusIndex].focus();
      screen.render();
    });

    portInput.key(['enter'], () => {
      portInput.cancel();
      doSave();
    });

    nameInput.focus();
    screen.render();
  });
}

function showMessage(
  screen: blessed.Widgets.Screen,
  type: 'success' | 'error',
  message: string
): Promise<void> {
  return new Promise((resolve) => {
    const color = type === 'success' ? 'green' : 'red';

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

    msgBox.display(`{${color}-fg}${message}{/${color}-fg}`, () => {
      msgBox.destroy();
      screen.render();
      resolve();
    });
  });
}
