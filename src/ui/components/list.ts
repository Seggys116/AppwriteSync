import blessed from 'blessed';
import { theme, listStyle } from '../theme.js';

export interface ListItem {
  label: string;
  value: string;
}

export interface ListOptions {
  parent: blessed.Widgets.Node;
  label: string;
  items: ListItem[];
  top: number | string;
  left: number | string;
  width: number | string;
  height: number | string;
  onSelect?: (item: ListItem) => void;
}

export function createList(options: ListOptions): blessed.Widgets.ListElement {
  const list = blessed.list({
    parent: options.parent,
    label: ` ${options.label} `,
    top: options.top,
    left: options.left,
    width: options.width,
    height: options.height,
    border: { type: 'line' },
    style: {
      border: { fg: theme.border },
      label: { fg: theme.title, bold: true } as any,
      selected: listStyle.selected,
      item: listStyle.item,
    },
    keys: true,
    vi: true,
    mouse: true,
    scrollable: true,
    items: options.items.map(i => i.label),
    tags: true,
  });

  if (options.onSelect) {
    list.on('select', (_, index) => {
      options.onSelect!(options.items[index]);
    });
  }

  return list;
}

export function updateListItems(list: blessed.Widgets.ListElement, items: ListItem[]): void {
  list.setItems(items.map(i => i.label));
}
