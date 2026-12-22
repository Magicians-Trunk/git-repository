/**
 * The text of a git config file, read as git reads it: sections, with or without a subsection, and
 * the keys in each, with git's quotes, escapes, comments and lines that go on to the next. This is
 * the one place that reads the text: the reader of a repository's whole config takes its entries.
 */

/** One key a config file sets. */
export interface ConfigEntry {
  /** The section's name, in lowercase, as git compares it. */
  section: string;
  /** The subsection's name as it is, or none. */
  subsection?: string;
  /** The key's name, in lowercase. */
  name: string;
  /** Its value, or none for a key with no `=`, which git takes as true. */
  value?: string;
}

/** What one backslash and the letter after it stand for in a value. */
const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  b: '\b',
  '\\': '\\',
  '"': '"',
};

/** Whether `char` is a space or a tab. */
const isBlank = (char: string | undefined) => char === ' ' || char === '\t';

/** Whether `char` starts a comment. */
const isComment = (char: string | undefined) => char === '#' || char === ';';

/** A reader that goes through `text` one character at a time. */
function cursor(text: string) {
  let at = 0;
  return {
    peek: () => text[at],
    /** The next character, or `''` at the end. */
    next: () => text[at++] ?? '',
    done: () => at >= text.length,
    /** Goes past the rest of the line, and its end. */
    skipLine: () => {
      while (at < text.length && text[at] !== '\n') {
        at += 1;
      }
      at += 1;
    },
    /** Goes past spaces and tabs. */
    skipBlanks: () => {
      while (isBlank(text[at])) {
        at += 1;
      }
    },
    /** The characters from here while `keep` holds for each. */
    take: (keep: (char: string) => boolean) => {
      const from = at;
      while (at < text.length && keep(text[at]!)) {
        at += 1;
      }
      return text.slice(from, at);
    },
  };
}

type Cursor = ReturnType<typeof cursor>;

/** A section's header, from after its `[` to after its `]`: its name, and its subsection if any. */
function header(read: Cursor): { section: string; subsection?: string } {
  const name = read.take((char) => char !== ']' && char !== '"' && !isBlank(char));
  read.skipBlanks();
  if (read.peek() !== '"') {
    read.skipLine();
    // The old form `[section.subsection]` gives the subsection in lowercase.
    const [section = '', ...rest] = name.toLowerCase().split('.');
    return rest.length === 0 ? { section } : { section, subsection: rest.join('.') };
  }
  read.next();
  let subsection = '';
  for (let char = read.next(); char !== '' && char !== '"'; char = read.next()) {
    subsection += char === '\\' ? read.next() : char;
  }
  read.skipLine();
  return { section: name.toLowerCase(), subsection };
}

/** A value, from after its `=` to the end of its line, which a backslash can carry on. */
function value(read: Cursor): string {
  let text = '';
  let quoted = false;
  let spaces = 0;
  for (let char = read.next(); char !== '' && char !== '\n'; char = read.next()) {
    if (!quoted && isBlank(char)) {
      if (text !== '') {
        spaces += 1;
      }
      continue;
    }
    if (!quoted && isComment(char)) {
      read.skipLine();
      break;
    }
    text += ' '.repeat(spaces);
    spaces = 0;
    if (char === '"') {
      quoted = !quoted;
    } else if (char !== '\\') {
      text += char;
    } else {
      const escaped = read.next();
      if (escaped !== '\n') {
        text += ESCAPES[escaped] ?? '';
      }
    }
  }
  return text;
}

/** Each key that the config file `text` sets, in its order. */
export function parseConfig(text: string): ConfigEntry[] {
  // A file written on Windows ends each line with a carriage return too.
  const read = cursor(text.replaceAll('\r\n', '\n'));
  const entries: ConfigEntry[] = [];
  let section: { section: string; subsection?: string } = { section: '' };
  while (!read.done()) {
    read.skipBlanks();
    const char = read.next();
    if (char === '\n') {
      continue;
    }
    if (char === '[') {
      section = header(read);
    } else if (isComment(char)) {
      read.skipLine();
    } else {
      const name = (char + read.take((next) => /[\w-]/.test(next))).toLowerCase();
      read.skipBlanks();
      if (read.peek() === '=') {
        read.next();
        entries.push({ ...section, name, value: value(read) });
      } else {
        read.skipLine();
        entries.push({ ...section, name });
      }
    }
  }
  return entries;
}
