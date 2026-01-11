/**
 * Connection Setup Screen
 *
 * Configures source and destination connections for the hybrid transfer.
 * Two sections: API (for schema + files), Database (for data)
 *
 * SIMPLIFIED: Storage is handled via Appwrite API - no direct storage config needed
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { InstanceConfig, AppwriteVersion } from '../../../transfer/types.js';
import { createConnection } from '../../../transfer/db/connection.js';
import { loadSavedConfigs, saveConfigs, type SavedConfigs } from '../../configPersistence.js';

export interface ConnectionSetupResult {
  cancelled: boolean;
  source?: InstanceConfig;
  destination?: InstanceConfig;
}

interface ConnectionInputs {
  // API
  apiEndpoint: blessed.Widgets.TextboxElement;
  apiProjectId: blessed.Widgets.TextboxElement;
  apiKey: blessed.Widgets.TextboxElement;
  selfSigned: blessed.Widgets.CheckboxElement;
  // Database
  dbHost: blessed.Widgets.TextboxElement;
  dbPort: blessed.Widgets.TextboxElement;
  dbUser: blessed.Widgets.TextboxElement;
  dbPassword: blessed.Widgets.TextboxElement;
  dbName: blessed.Widgets.TextboxElement;
  // Encryption
  opensslKey: blessed.Widgets.TextboxElement;
  // Version
  versionList: blessed.Widgets.ListElement;
}

/**
 * Show instance configuration form
 */
async function showInstanceConfig(
  screen: blessed.Widgets.Screen,
  title: string,
  existing?: InstanceConfig
): Promise<InstanceConfig | null> {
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
      label: ` ${title} `,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
      scrollable: true,
      alwaysScroll: true,
      scrollbar: {
        ch: ' ',
        style: { bg: theme.muted },
      },
    });

    // Create two columns for the two sections
    const apiBox = blessed.box({
      parent: container,
      label: ' API (Schema & Files) ',
      top: 1,
      left: 1,
      width: '48%',
      height: 14,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
      },
    });

    const dbBox = blessed.box({
      parent: container,
      label: ' Database (Data Transfer) ',
      top: 1,
      right: 1,
      width: '48%',
      height: 17,
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success } as any,
      },
    });

    // API Section
    const inputs: Partial<ConnectionInputs> = {};

    blessed.text({
      parent: apiBox,
      top: 0,
      left: 1,
      content: 'Endpoint:',
      style: { fg: theme.label },
    });
    inputs.apiEndpoint = blessed.textbox({
      parent: apiBox,
      top: 1,
      left: 1,
      width: '95%',
      height: 1,
      inputOnFocus: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.primary, fg: 'black' },
      },
    });

    blessed.text({
      parent: apiBox,
      top: 3,
      left: 1,
      content: 'Project ID:',
      style: { fg: theme.label },
    });
    inputs.apiProjectId = blessed.textbox({
      parent: apiBox,
      top: 4,
      left: 1,
      width: '95%',
      height: 1,
      inputOnFocus: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.primary, fg: 'black' },
      },
    });

    blessed.text({
      parent: apiBox,
      top: 6,
      left: 1,
      content: 'API Key:',
      style: { fg: theme.label },
    });
    inputs.apiKey = blessed.textbox({
      parent: apiBox,
      top: 7,
      left: 1,
      width: '95%',
      height: 1,
      inputOnFocus: true,
      censor: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.primary, fg: 'black' },
      },
    });

    // Self-signed certificate checkbox
    inputs.selfSigned = blessed.checkbox({
      parent: apiBox,
      top: 9,
      left: 1,
      text: 'Allow self-signed SSL certificates',
      checked: false,
      style: {
        fg: theme.label,
        focus: { fg: theme.highlight },
      },
      mouse: true,
      keys: true,
    });

    // Database Section
    blessed.text({
      parent: dbBox,
      top: 0,
      left: 1,
      content: 'Host:',
      style: { fg: theme.label },
    });
    inputs.dbHost = blessed.textbox({
      parent: dbBox,
      top: 1,
      left: 1,
      width: '60%',
      height: 1,
      inputOnFocus: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.success, fg: 'black' },
      },
    });

    blessed.text({
      parent: dbBox,
      top: 0,
      left: '65%',
      content: 'Port:',
      style: { fg: theme.label },
    });
    inputs.dbPort = blessed.textbox({
      parent: dbBox,
      top: 1,
      left: '65%',
      width: '30%',
      height: 1,
      inputOnFocus: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.success, fg: 'black' },
      },
    });

    blessed.text({
      parent: dbBox,
      top: 3,
      left: 1,
      content: 'User:',
      style: { fg: theme.label },
    });
    inputs.dbUser = blessed.textbox({
      parent: dbBox,
      top: 4,
      left: 1,
      width: '95%',
      height: 1,
      inputOnFocus: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.success, fg: 'black' },
      },
    });

    blessed.text({
      parent: dbBox,
      top: 6,
      left: 1,
      content: 'Password:',
      style: { fg: theme.label },
    });
    inputs.dbPassword = blessed.textbox({
      parent: dbBox,
      top: 7,
      left: 1,
      width: '95%',
      height: 1,
      inputOnFocus: true,
      censor: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.success, fg: 'black' },
      },
    });

    blessed.text({
      parent: dbBox,
      top: 9,
      left: 1,
      content: 'Database:',
      style: { fg: theme.label },
    });
    inputs.dbName = blessed.textbox({
      parent: dbBox,
      top: 10,
      left: 1,
      width: '95%',
      height: 1,
      inputOnFocus: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.success, fg: 'black' },
      },
    });

    blessed.text({
      parent: dbBox,
      top: 12,
      left: 1,
      content: 'OpenSSL Key (_APP_OPENSSL_KEY_V1):',
      style: { fg: theme.label },
    });
    inputs.opensslKey = blessed.textbox({
      parent: dbBox,
      top: 13,
      left: 1,
      width: '95%',
      height: 1,
      inputOnFocus: true,
      censor: true,
      style: {
        fg: theme.highlight,
        bg: 'black',
        focus: { bg: theme.success, fg: 'black' },
      },
    });

    // Version selection
    const versionBox = blessed.box({
      parent: container,
      label: ' Appwrite Version ',
      top: 19,
      left: 1,
      width: '48%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
      },
    });

    inputs.versionList = blessed.list({
      parent: versionBox,
      top: 0,
      left: 1,
      width: '95%',
      height: 3,
      style: {
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: ['1.7.4 (Source/Old)', '1.8.1 (Destination/New)'],
    });

    // Status/Test area
    const statusBox = blessed.box({
      parent: container,
      label: ' Connection Status ',
      top: 19,
      right: 1,
      width: '48%',
      height: 5,
      border: { type: 'line' },
      style: {
        border: { fg: theme.muted },
        label: { fg: theme.muted } as any,
      },
      content: '{gray-fg}Press Test to verify connections{/gray-fg}',
      tags: true,
    });

    // Buttons
    const testBtn = createButton(container, 'Test Connections', theme.warning, { bottom: 2, left: 2 });
    const saveBtn = createButton(container, 'Save', theme.success, { bottom: 2, left: 22 });
    const cancelBtn = createButton(container, 'Cancel', theme.muted, { bottom: 2, right: 2 });

    // Help text
    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab: next field | Enter: activate | Esc: cancel{/gray-fg}',
      tags: true,
    });

    // Pre-fill values if editing
    if (existing) {
      inputs.apiEndpoint!.setValue(existing.api.endpoint);
      inputs.apiProjectId!.setValue(existing.api.projectId);
      inputs.apiKey!.setValue(existing.api.apiKey);
      if (existing.api.selfSigned) {
        inputs.selfSigned!.check();
      }
      inputs.dbHost!.setValue(existing.database.host);
      inputs.dbPort!.setValue(String(existing.database.port));
      inputs.dbUser!.setValue(existing.database.user);
      inputs.dbPassword!.setValue(existing.database.password);
      inputs.dbName!.setValue(existing.database.database);
      if (existing.opensslKey) {
        inputs.opensslKey!.setValue(existing.opensslKey);
      }
      inputs.versionList!.select(existing.appwriteVersion === '1.7.4' ? 0 : 1);
    } else {
      // Defaults
      inputs.dbPort!.setValue('3306');
      inputs.dbName!.setValue('appwrite');
      inputs.versionList!.select(1);
      inputs.selfSigned!.check(); // Default to checked for self-hosted
    }

    // Focus navigation
    const focusableElements = [
      inputs.apiEndpoint!,
      inputs.apiProjectId!,
      inputs.apiKey!,
      inputs.selfSigned!,
      inputs.dbHost!,
      inputs.dbPort!,
      inputs.dbUser!,
      inputs.dbPassword!,
      inputs.dbName!,
      inputs.opensslKey!,
      inputs.versionList!,
      testBtn,
      saveBtn,
      cancelBtn,
    ];
    let focusIndex = 0;

    const tabHandler = () => {
      focusIndex = (focusIndex + 1) % focusableElements.length;
      focusableElements[focusIndex].focus();
      screen.render();
    };

    const shiftTabHandler = () => {
      focusIndex = (focusIndex - 1 + focusableElements.length) % focusableElements.length;
      focusableElements[focusIndex].focus();
      screen.render();
    };

    const escapeHandler = () => {
      cleanup();
      resolve(null);
    };

    screen.key(['tab'], tabHandler);
    screen.key(['S-tab'], shiftTabHandler);
    screen.key(['escape'], escapeHandler);

    const cleanup = () => {
      screen.unkey('tab', tabHandler);
      screen.unkey('S-tab', shiftTabHandler);
      screen.unkey('escape', escapeHandler);
      while (screen.children.length > 0) {
        screen.children[0].destroy();
      }
      screen.render();
    };

    // Add Tab handlers to textboxes
    // Important: We need to strip tab characters that may get inserted before our handler runs
    const textboxes = [
      inputs.apiEndpoint!,
      inputs.apiProjectId!,
      inputs.apiKey!,
      inputs.dbHost!,
      inputs.dbPort!,
      inputs.dbUser!,
      inputs.dbPassword!,
      inputs.dbName!,
      inputs.opensslKey!,
    ];

    // Helper to get clean value (strips tabs that may have been inserted)
    const getCleanValue = (input: blessed.Widgets.TextboxElement): string => {
      return input.getValue().replace(/\t/g, '').trim();
    };

    textboxes.forEach((input) => {
      input.key(['tab'], () => {
        // Submit current value (saves it), then strip any tabs
        input.submit();
        const cleanValue = getCleanValue(input);
        input.setValue(cleanValue);

        const nextIdx = focusableElements.indexOf(input) + 1;
        focusIndex = nextIdx >= focusableElements.length ? 0 : nextIdx;
        focusableElements[focusIndex].focus();
        screen.render();
      });

      input.key(['S-tab'], () => {
        input.submit();
        const cleanValue = getCleanValue(input);
        input.setValue(cleanValue);

        const prevIdx = focusableElements.indexOf(input) - 1;
        focusIndex = prevIdx < 0 ? focusableElements.length - 1 : prevIdx;
        focusableElements[focusIndex].focus();
        screen.render();
      });

      input.key(['enter'], () => {
        input.submit();
        const nextIdx = focusableElements.indexOf(input) + 1;
        focusIndex = nextIdx >= focusableElements.length ? 0 : nextIdx;
        focusableElements[focusIndex].focus();
        screen.render();
      });

      input.key(['escape'], () => {
        input.cancel();
        escapeHandler();
      });
    });

    // Test connections
    testBtn.on('press', async () => {
      statusBox.setContent('{yellow-fg}Testing connections...{/yellow-fg}');
      screen.render();

      const results: string[] = [];

      // Test database
      try {
        const dbConfig = {
          host: getCleanValue(inputs.dbHost!),
          port: parseInt(getCleanValue(inputs.dbPort!) || '3306', 10),
          user: getCleanValue(inputs.dbUser!),
          password: inputs.dbPassword!.getValue().replace(/\t/g, ''), // Don't trim password
          database: getCleanValue(inputs.dbName!),
        };
        const conn = await createConnection(dbConfig);
        await conn.disconnect();
        results.push('{green-fg}DB: OK{/green-fg}');
      } catch (err) {
        results.push(`{red-fg}DB: ${err instanceof Error ? err.message : 'Failed'}{/red-fg}`);
      }

      // Test API (basic connectivity check)
      try {
        const endpoint = getCleanValue(inputs.apiEndpoint!);
        if (endpoint) {
          // Disable TLS verification for self-signed certs
          if (inputs.selfSigned!.checked) {
            process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
          } else {
            delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
          }

          // Simple fetch to check endpoint is reachable
          const healthUrl = endpoint.replace(/\/v1$/, '/v1/health');
          const response = await fetch(healthUrl, { method: 'GET' });
          if (response.ok) {
            results.push('{green-fg}API: OK{/green-fg}');
          } else {
            results.push(`{yellow-fg}API: ${response.status}{/yellow-fg}`);
          }
        } else {
          results.push('{yellow-fg}API: No endpoint{/yellow-fg}');
        }
      } catch (err) {
        results.push(`{red-fg}API: ${err instanceof Error ? err.message : 'Failed'}{/red-fg}`);
      }

      statusBox.setContent(results.join('\n'));
      screen.render();
    });

    // Save
    saveBtn.on('press', () => {
      const versionIdx = (inputs.versionList! as any).selected as number;
      const opensslKey = inputs.opensslKey!.getValue().replace(/\t/g, ''); // Don't trim key

      const config: InstanceConfig = {
        name: title,
        api: {
          endpoint: getCleanValue(inputs.apiEndpoint!),
          projectId: getCleanValue(inputs.apiProjectId!),
          apiKey: inputs.apiKey!.getValue().replace(/\t/g, ''), // Don't trim API key
          selfSigned: inputs.selfSigned!.checked,
        },
        database: {
          host: getCleanValue(inputs.dbHost!),
          port: parseInt(getCleanValue(inputs.dbPort!) || '3306', 10),
          user: getCleanValue(inputs.dbUser!),
          password: inputs.dbPassword!.getValue().replace(/\t/g, ''), // Don't trim password
          database: getCleanValue(inputs.dbName!),
        },
        appwriteVersion: versionIdx === 0 ? '1.7.4' : '1.8.1',
        opensslKey: opensslKey || undefined, // Only include if provided
      };

      cleanup();
      resolve(config);
    });

    cancelBtn.on('press', () => {
      cleanup();
      resolve(null);
    });

    inputs.apiEndpoint!.focus();
    screen.render();
  });
}

/**
 * Show the connection setup wizard
 */
export async function showConnectionSetup(
  screen: blessed.Widgets.Screen,
  existingSource?: InstanceConfig,
  existingDest?: InstanceConfig
): Promise<ConnectionSetupResult> {
  // Load saved configs if no existing configs provided
  const savedConfigs = loadSavedConfigs();
  const sourceConfig = existingSource || savedConfigs.source;
  const destConfig = existingDest || savedConfigs.destination;

  // First configure source
  const source = await showInstanceConfig(screen, 'Source Instance Configuration', sourceConfig);
  if (!source) {
    return { cancelled: true };
  }

  // Then configure destination
  const destination = await showInstanceConfig(screen, 'Destination Instance Configuration', destConfig);
  if (!destination) {
    return { cancelled: true };
  }

  // Save configs for next time
  saveConfigs({ source, destination });

  return {
    cancelled: false,
    source,
    destination,
  };
}
