export const theme = {
  primary: 'cyan',
  success: 'green',
  warning: 'yellow',
  error: 'red',
  muted: 'gray',
  highlight: 'white',
  border: 'blue',
  title: 'cyan',
  selected: 'cyan',
  label: 'white',
  focusBg: 'cyan',
  focusFg: 'black',
} as const;

// Button style helper - creates consistent button styling
export const buttonStyle = (bgColor: string) => ({
  fg: 'black',
  bg: bgColor,
  bold: false,
  focus: {
    bg: theme.focusBg,
    fg: theme.focusFg,
    bold: true,
  },
  hover: {
    bg: theme.focusBg,
    fg: theme.focusFg,
  },
});

export const boxStyle = {
  border: {
    type: 'line' as const,
    fg: theme.border,
  },
  style: {
    border: {
      fg: theme.border,
    },
    label: {
      fg: theme.title,
      bold: true,
    },
  },
};

export const listStyle = {
  selected: {
    bg: theme.primary,
    fg: 'black',
    bold: true,
  },
  item: {
    fg: theme.label,
  },
};

export const progressStyle = {
  pch: '\u2588',  // Full block character for progress
  bch: '\u2591',  // Light shade for empty
  style: {
    bar: {
      bg: 'black',
      fg: theme.success,
    },
  },
};
