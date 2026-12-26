const useColor = process.stdout.isTTY === true && process.env.NO_COLOR === undefined;

function paint(code: string, text: string): string {
  return useColor ? `\x1b[${code}m${text}\x1b[0m` : text;
}

export const ui = {
  bold: (text: string) => paint("1", text),
  dim: (text: string) => paint("2", text),
  green: (text: string) => paint("32", text),
  red: (text: string) => paint("31", text),
  yellow: (text: string) => paint("33", text),
  cyan: (text: string) => paint("36", text),
  magenta: (text: string) => paint("35", text),
  gray: (text: string) => paint("90", text),
};
