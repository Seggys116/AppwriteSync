/**
 * Project Selection Screen
 *
 * Lists projects from the source Appwrite instance and allows
 * the user to select which project to transfer.
 */

import blessed from 'blessed';
import { theme } from '../../theme.js';
import { createButton } from '../../components/button.js';
import type { InstanceConfig } from '../../../transfer/types.js';
import { createConnection } from '../../../transfer/db/connection.js';

export interface ProjectSelectResult {
  cancelled: boolean;
  projectId?: string;
  projectName?: string;
}

interface ProjectInfo {
  id: string;
  internalId: string;
  name: string;
  resourceCounts?: Record<string, number>;
}

/**
 * Show project selection screen
 */
export async function showProjectSelect(
  screen: blessed.Widgets.Screen,
  sourceConfig: InstanceConfig
): Promise<ProjectSelectResult> {
  return new Promise(async (resolve) => {
    // Clear screen
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const container = blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: '90%',
      height: '90%',
      label: ' Select Project to Transfer ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Loading indicator
    const loadingBox = blessed.box({
      parent: container,
      top: 'center',
      left: 'center',
      width: 40,
      height: 3,
      content: '{center}{yellow-fg}Loading projects...{/yellow-fg}{/center}',
      tags: true,
    });
    screen.render();

    // Load projects from source database
    let projects: ProjectInfo[] = [];
    let loadError: string | null = null;

    try {
      const conn = await createConnection(sourceConfig.database);
      const projectList = await conn.listProjects();

      projects = projectList.map(p => ({
        id: p.id,
        internalId: p.internalId,
        name: p.name,
      }));

      // Optionally get resource counts for each project
      for (const project of projects) {
        try {
          const counts = await conn.query(
            `SELECT table_name, TABLE_ROWS as count
             FROM information_schema.tables
             WHERE table_schema = ? AND table_name LIKE ?`,
            [sourceConfig.database.database, `_${project.internalId}_%`]
          ) as Array<{ table_name: string; count: number }>;

          project.resourceCounts = {
            tables: counts.length,
          };
        } catch {
          // Ignore count errors
        }
      }

      await conn.disconnect();
    } catch (error) {
      loadError = error instanceof Error ? error.message : 'Failed to load projects';
    }

    // Remove loading indicator
    loadingBox.destroy();

    if (loadError) {
      const errorBox = blessed.box({
        parent: container,
        top: 'center',
        left: 'center',
        width: '80%',
        height: 5,
        content: `{center}{red-fg}Error: ${loadError}{/red-fg}{/center}`,
        tags: true,
        border: { type: 'line' },
        style: { border: { fg: theme.error } },
      });

      const backBtn = createButton(container, 'Back', theme.muted, { bottom: 2, left: 'center' });

      backBtn.on('press', () => {
        while (screen.children.length > 0) {
          screen.children[0].destroy();
        }
        resolve({ cancelled: true });
      });

      backBtn.focus();
      screen.render();
      return;
    }

    if (projects.length === 0) {
      blessed.box({
        parent: container,
        top: 'center',
        left: 'center',
        width: '80%',
        height: 5,
        content: '{center}{yellow-fg}No projects found in source database{/yellow-fg}{/center}',
        tags: true,
        border: { type: 'line' },
        style: { border: { fg: theme.warning } },
      });

      const backBtn = createButton(container, 'Back', theme.muted, { bottom: 2, left: 'center' });

      backBtn.on('press', () => {
        while (screen.children.length > 0) {
          screen.children[0].destroy();
        }
        resolve({ cancelled: true });
      });

      backBtn.focus();
      screen.render();
      return;
    }

    // Project list
    const projectList = blessed.list({
      parent: container,
      label: ' Projects ',
      top: 1,
      left: 1,
      width: '55%',
      height: '75%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
        selected: { bg: theme.primary, fg: 'black', bold: true },
        item: { fg: theme.label },
      },
      keys: true,
      vi: true,
      mouse: true,
      items: projects.map(p => `  ${p.name} (${p.id})`),
      tags: true,
    });

    // Project details
    const detailsBox = blessed.box({
      parent: container,
      label: ' Project Details ',
      top: 1,
      right: 1,
      width: '40%',
      height: '75%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title } as any,
      },
      content: '{gray-fg}Select a project to view details{/gray-fg}',
      tags: true,
    });

    let selectedProject: ProjectInfo | null = projects.length > 0 ? projects[0] : null;

    const updateDetails = (index: number) => {
      if (index >= 0 && index < projects.length) {
        selectedProject = projects[index];
        const counts = selectedProject.resourceCounts || {};

        detailsBox.setContent(
          `{bold}Name:{/bold} ${selectedProject.name}\n\n` +
          `{bold}Project ID:{/bold}\n${selectedProject.id}\n\n` +
          `{bold}Internal ID:{/bold}\n${selectedProject.internalId}\n\n` +
          `{bold}Tables:{/bold} ${counts.tables || 'N/A'}\n\n` +
          `{gray-fg}This project will be transferred\nfrom source to destination.{/gray-fg}`
        );
      } else {
        selectedProject = null;
        detailsBox.setContent('{gray-fg}No project selected{/gray-fg}');
      }
      screen.render();
    };

    projectList.on('select item', (_, index) => updateDetails(index));

    // Buttons
    const selectBtn = createButton(container, 'Select Project', theme.success, { bottom: 2, left: 2 });
    const refreshBtn = createButton(container, 'Refresh', theme.warning, { bottom: 2, left: 22 });
    const cancelBtn = createButton(container, 'Cancel', theme.muted, { bottom: 2, right: 2 });

    // Help text
    blessed.text({
      parent: container,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Tab: cycle focus | Enter: select | j/k: navigate | Esc: cancel{/gray-fg}',
      tags: true,
    });

    // Focus handling
    const focusableElements = [projectList, selectBtn, refreshBtn, cancelBtn];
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
      resolve({ cancelled: true });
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

    // Select handler
    const doSelect = () => {
      if (selectedProject) {
        cleanup();
        resolve({
          cancelled: false,
          projectId: selectedProject.id,
          projectName: selectedProject.name,
        });
      }
    };

    selectBtn.on('press', doSelect);
    projectList.on('select', doSelect);

    // Refresh handler
    refreshBtn.on('press', () => {
      cleanup();
      showProjectSelect(screen, sourceConfig).then(resolve);
    });

    cancelBtn.on('press', () => {
      cleanup();
      resolve({ cancelled: true });
    });

    // Initial selection
    if (projects.length > 0) {
      projectList.select(0);
      updateDetails(0);
    }

    projectList.focus();
    screen.render();
  });
}
