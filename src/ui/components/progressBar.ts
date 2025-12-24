import blessed from 'blessed';
import { theme } from '../theme.js';

export interface ProgressBarOptions {
  parent: blessed.Widgets.Node;
  label: string;
  top: number | string;
  left: number | string;
  width: number | string;
  height?: number;
}

export interface ProgressBarInstance {
  element: blessed.Widgets.ProgressBarElement;
  update: (current: number, total: number, label?: string) => void;
  setLabel: (label: string) => void;
  complete: () => void;
}

export function createProgressBar(options: ProgressBarOptions): ProgressBarInstance {
  const container = blessed.box({
    parent: options.parent,
    top: options.top,
    left: options.left,
    width: options.width,
    height: options.height || 3,
  });

  const labelText = blessed.text({
    parent: container,
    content: options.label,
    top: 0,
    left: 0,
    style: { fg: theme.label },
  });

  const progressBar = blessed.progressbar({
    parent: container,
    top: 1,
    left: 0,
    width: '80%',
    height: 1,
    orientation: 'horizontal',
    pch: '\u2588',
    bch: '\u2591',
    style: {
      bar: {
        bg: 'black',
        fg: theme.success,
      },
    },
    filled: 0,
  });

  const countText = blessed.text({
    parent: container,
    content: '0/0',
    top: 1,
    left: '82%',
    style: { fg: theme.muted },
  });

  return {
    element: progressBar,
    update: (current: number, total: number, label?: string) => {
      const percent = total > 0 ? Math.round((current / total) * 100) : 0;
      progressBar.setProgress(percent);
      countText.setContent(`${current}/${total}`);
      if (label) labelText.setContent(label);
      options.parent.screen.render();
    },
    setLabel: (label: string) => {
      labelText.setContent(label);
      options.parent.screen.render();
    },
    complete: () => {
      progressBar.setProgress(100);
      progressBar.style.bar.fg = theme.success;
      options.parent.screen.render();
    },
  };
}

export interface MultiProgressOptions {
  parent: blessed.Widgets.Node;
  top: number | string;
  left: number | string;
  width: number | string;
  labels: string[];
}

export function createMultiProgress(options: MultiProgressOptions): {
  bars: Record<string, ProgressBarInstance>;
  updateBar: (key: string, current: number, total: number) => void;
} {
  const bars: Record<string, ProgressBarInstance> = {};

  options.labels.forEach((label, index) => {
    const key = label.toLowerCase().replace(/\s+/g, '_');
    bars[key] = createProgressBar({
      parent: options.parent,
      label: label.padEnd(14),
      top: typeof options.top === 'number' ? options.top + index * 2 : `${parseInt(options.top as string) + index * 2}`,
      left: options.left,
      width: options.width,
      height: 2,
    });
  });

  return {
    bars,
    updateBar: (key: string, current: number, total: number) => {
      if (bars[key]) {
        bars[key].update(current, total);
      }
    },
  };
}
