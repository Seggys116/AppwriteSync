import blessed from 'blessed';
import { theme } from '../theme.js';
import { DiffResult, getDiffSummary } from '../../sync/diff.js';
import { DiffItem } from '../../sync/types.js';
import { DocumentInfo, FileInfo, extractDataFields } from '../../appwrite/types.js';
import { MigrationOptions } from './configSetup.js';

export interface DiffViewResult {
  confirmed: boolean;
  documentResolutions: Map<string, 'skip' | 'overwrite'>;
  fileResolutions: Map<string, 'skip' | 'overwrite'>;
}

export async function showDiffView(
  screen: blessed.Widgets.Screen,
  diff: DiffResult,
  migrationOptions?: MigrationOptions
): Promise<DiffViewResult> {
  return new Promise(async (resolve) => {
    // Clear all existing children
    while (screen.children.length > 0) {
      screen.children[0].destroy();
    }

    const summary = getDiffSummary(diff);
    const documentResolutions = new Map<string, 'skip' | 'overwrite'>();
    const fileResolutions = new Map<string, 'skip' | 'overwrite'>();

    const container = blessed.box({
      parent: screen,
      top: 1,
      left: 'center',
      width: '95%',
      height: '95%',
      label: ' Sync Preview ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.border },
        label: { fg: theme.title, bold: true } as any,
      },
    });

    // Build migration info string
    const migrationInfo = migrationOptions
      ? `{cyan-fg}Migrating:{/cyan-fg} ${[
          migrationOptions.databases && 'DBs',
          migrationOptions.collections && 'Collections',
          migrationOptions.attributes && 'Attrs',
          migrationOptions.indexes && 'Indexes',
          migrationOptions.documents && 'Docs',
          migrationOptions.buckets && 'Buckets',
          migrationOptions.files && 'Files',
        ].filter(Boolean).join(', ')}\n\n`
      : '';

    // Summary section
    const summaryBox = blessed.box({
      parent: container,
      top: 1,
      left: 1,
      width: '98%',
      height: 14,
      label: ' Summary ',
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
      },
      tags: true,
      content:
        migrationInfo +
        `{green-fg}NEW (will create):{/green-fg}\n` +
        `  Databases: ${summary.newDatabases}\n` +
        `  Collections: ${summary.newCollections}\n` +
        `  Attributes: ${summary.newAttributes}\n` +
        `  Indexes: ${summary.newIndexes}\n` +
        `  Documents: ${summary.newDocuments}\n` +
        `  Buckets: ${summary.newBuckets}\n` +
        `  Files: ${summary.newFiles}\n\n` +
        `{yellow-fg}CONFLICTS:{/yellow-fg} ${summary.changedDocuments} documents, ${summary.changedFiles} files\n` +
        `{gray-fg}UNCHANGED:{/gray-fg} ${summary.unchangedDocuments} documents, ${summary.unchangedFiles} files (skipping)`,
    });

    // Conflicts section
    const hasConflicts = summary.changedDocuments > 0 || summary.changedFiles > 0;

    let conflictList: blessed.Widgets.ListElement | null = null;

    if (hasConflicts) {
      const conflictBox = blessed.box({
        parent: container,
        top: 16,
        left: 1,
        width: '98%',
        height: '50%',
        label: ' Conflicts (different data) ',
        border: { type: 'line' },
        style: {
          border: { fg: theme.warning },
          label: { fg: theme.warning } as any,
        },
      });

      conflictList = blessed.list({
        parent: conflictBox,
        top: 0,
        left: 0,
        width: '100%',
        height: '80%',
        style: {
          selected: { bg: theme.warning, fg: 'black', bold: true },
          item: { fg: theme.label },
        },
        keys: true,
        vi: true,
        mouse: true,
        scrollable: true,
        items: [
          ...diff.documents.toUpdate.map((d: DiffItem<DocumentInfo>) => `[DOC] ${d.source.$databaseId}/${d.source.$collectionId}/${d.id}`),
          ...diff.files.toUpdate.map((f: DiffItem<FileInfo & { bucketId: string }>) => `[FILE] ${f.source.bucketId}/${f.source.name}`),
        ],
        tags: true,
      });

      blessed.box({
        parent: conflictBox,
        bottom: 0,
        left: 0,
        width: '100%',
        height: 3,
        content: '{gray-fg}[S] Skip selected  [O] Overwrite selected  [A] Skip all  [W] Overwrite all{/gray-fg}',
        tags: true,
      });

      // Track resolutions for each conflict
      const allConflicts: Array<{ type: 'doc' | 'file'; item: DiffItem<DocumentInfo> | DiffItem<FileInfo & { bucketId: string }> }> = [
        ...diff.documents.toUpdate.map((d: DiffItem<DocumentInfo>) => ({ type: 'doc' as const, item: d })),
        ...diff.files.toUpdate.map((f: DiffItem<FileInfo & { bucketId: string }>) => ({ type: 'file' as const, item: f })),
      ];

      // Initialize all as 'skip'
      diff.documents.toUpdate.forEach((d: DiffItem<DocumentInfo>) => documentResolutions.set(d.id, 'skip'));
      diff.files.toUpdate.forEach((f: DiffItem<FileInfo & { bucketId: string }>) => fileResolutions.set(f.id, 'skip'));

      const updateListItem = (index: number) => {
        if (!conflictList) return;
        const conflict = allConflicts[index];
        const resolution = conflict.type === 'doc'
          ? documentResolutions.get(conflict.item.id)
          : fileResolutions.get(conflict.item.id);

        const prefix = resolution === 'overwrite' ? '{green-fg}[OVERWRITE]{/green-fg}' : '{gray-fg}[SKIP]{/gray-fg}';
        const label = conflict.type === 'doc'
          ? `${prefix} [DOC] ${(conflict.item as DiffItem<DocumentInfo>).source.$databaseId}/${(conflict.item as DiffItem<DocumentInfo>).source.$collectionId}/${conflict.item.id}`
          : `${prefix} [FILE] ${(conflict.item as DiffItem<FileInfo & { bucketId: string }>).source.bucketId}/${(conflict.item as DiffItem<FileInfo & { bucketId: string }>).source.name}`;

        (conflictList as any).setItem(index, label);
        screen.render();
      };

      screen.key(['s', 'S'], () => {
        if (!conflictList) return;
        const selected = (conflictList as any).selected as number;
        const conflict = allConflicts[selected];
        if (conflict.type === 'doc') {
          documentResolutions.set(conflict.item.id, 'skip');
        } else {
          fileResolutions.set(conflict.item.id, 'skip');
        }
        updateListItem(selected);
      });

      screen.key(['o', 'O'], () => {
        if (!conflictList) return;
        const selected = (conflictList as any).selected as number;
        const conflict = allConflicts[selected];
        if (conflict.type === 'doc') {
          documentResolutions.set(conflict.item.id, 'overwrite');
        } else {
          fileResolutions.set(conflict.item.id, 'overwrite');
        }
        updateListItem(selected);
      });

      screen.key(['a', 'A'], () => {
        diff.documents.toUpdate.forEach((d: DiffItem<DocumentInfo>, i: number) => {
          documentResolutions.set(d.id, 'skip');
          updateListItem(i);
        });
        diff.files.toUpdate.forEach((f: DiffItem<FileInfo & { bucketId: string }>, i: number) => {
          fileResolutions.set(f.id, 'skip');
          updateListItem(diff.documents.toUpdate.length + i);
        });
      });

      screen.key(['w', 'W'], () => {
        diff.documents.toUpdate.forEach((d: DiffItem<DocumentInfo>, i: number) => {
          documentResolutions.set(d.id, 'overwrite');
          updateListItem(i);
        });
        diff.files.toUpdate.forEach((f: DiffItem<FileInfo & { bucketId: string }>, i: number) => {
          fileResolutions.set(f.id, 'overwrite');
          updateListItem(diff.documents.toUpdate.length + i);
        });
      });

      // View diff for selected item
      screen.key(['v', 'V'], () => {
        if (!conflictList) return;
        const selected = (conflictList as any).selected as number;
        const conflict = allConflicts[selected];

        if (conflict.type === 'doc') {
          const doc = conflict.item as DiffItem<DocumentInfo>;
          showDocumentDiff(screen, doc).then(() => {
            screen.render();
          });
        }
      });

      conflictList.focus();
    }

    // Buttons
    const confirmBtn = blessed.button({
      parent: container,
      content: ' Confirm Sync ',
      bottom: 1,
      left: 'center',
      shrink: true,
      padding: { left: 2, right: 2 },
      style: { fg: 'black', bg: theme.success, focus: { bg: 'white', fg: 'black' } },
      mouse: true,
      keys: true,
    });

    const cancelBtn = blessed.button({
      parent: container,
      content: ' Cancel ',
      bottom: 1,
      right: 3,
      shrink: true,
      padding: { left: 1, right: 1 },
      style: { fg: 'black', bg: theme.error, focus: { bg: 'white', fg: 'black' } },
      mouse: true,
      keys: true,
    });

    blessed.text({
      parent: container,
      bottom: 0,
      left: 2,
      content: '{gray-fg}[C] Confirm  [Esc] Cancel  [V] View diff{/gray-fg}',
      tags: true,
    });

    confirmBtn.on('press', () => {
      resolve({ confirmed: true, documentResolutions, fileResolutions });
    });

    cancelBtn.on('press', () => {
      resolve({ confirmed: false, documentResolutions, fileResolutions });
    });

    screen.key(['c', 'C'], () => {
      resolve({ confirmed: true, documentResolutions, fileResolutions });
    });

    screen.key(['escape'], () => {
      resolve({ confirmed: false, documentResolutions, fileResolutions });
    });

    screen.render();
  });
}

async function showDocumentDiff(screen: blessed.Widgets.Screen, doc: DiffItem<DocumentInfo>): Promise<void> {
  return new Promise((resolve) => {
    const diffBox = blessed.box({
      parent: screen,
      top: 'center',
      left: 'center',
      width: '80%',
      height: '80%',
      label: ` Document Diff: ${doc.id} `,
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
        bg: 'black',
      },
    });

    const sourceData = extractDataFields(doc.source);
    const destData = doc.dest ? extractDataFields(doc.dest) : {};

    blessed.box({
      parent: diffBox,
      label: ' Source ',
      top: 1,
      left: 1,
      width: '48%',
      height: '85%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.primary },
        label: { fg: theme.primary } as any,
      },
      content: JSON.stringify(sourceData, null, 2),
      scrollable: true,
      alwaysScroll: true,
      keys: true,
      vi: true,
    });

    blessed.box({
      parent: diffBox,
      label: ' Destination ',
      top: 1,
      right: 1,
      width: '48%',
      height: '85%',
      border: { type: 'line' },
      style: {
        border: { fg: theme.success },
        label: { fg: theme.success } as any,
      },
      content: JSON.stringify(destData, null, 2),
      scrollable: true,
      alwaysScroll: true,
      keys: true,
      vi: true,
    });

    blessed.text({
      parent: diffBox,
      bottom: 0,
      left: 'center',
      content: '{gray-fg}Press Esc to close{/gray-fg}',
      tags: true,
    });

    const closeHandler = () => {
      diffBox.destroy();
      screen.render();
      (screen as any).unkey(['escape'], closeHandler);
      resolve();
    };

    screen.key(['escape'], closeHandler);
    screen.render();
  });
}
