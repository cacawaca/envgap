import { lineFinder, scan, scanMarkup } from './scanner.js';

// Finds environment variables read by a source file: { uses: [{ name, line, optional }], dynamic }.
// `optional`: the code has a default or only asks whether the variable is set.
// `dynamic` counts lookups by a computed name, which cannot be checked.
export function codeUses(text, lang) {
  const { code, strings } = lang === 'html' ? scanMarkup(text) : scan(text, lang);
  const src = { text, code, lineAt: lineFinder(text), stringAt: new Map(strings.map((s) => [s.start, s])), uses: [], dynamic: 0 };
  if (['jsx', 'ts', 'tsx', 'html'].includes(lang)) javascript(src);
  else if (lang === 'python') python(src);
  else for (const [pattern, options] of CALLS[lang] ?? []) calls(src, pattern, options);
  const uses = src.uses.sort((a, b) => a.index - b.index).map(({ index, ...use }) => use);
  return { uses, dynamic: src.dynamic };
}

const NAME = /^[A-Za-z_]\w*$/;

function add({ uses, lineAt }, name, index, optional) {
  if (NAME.test(name)) uses.push({ name, line: lineAt(index), optional, index });
}

// The value of a plain string literal that starts at `i`, or null.
function stringValue({ text, stringAt }, i) {
  const string = stringAt.get(i);
  return string?.plain ? { value: text.slice(string.from, string.to), end: string.end } : null;
}

// --- JavaScript and TypeScript ------------------------------------------------------------------------------------

const ENV = String.raw`(?<![.\w$])(?:process\s*\??\.\s*env|globalThis\s*\.\s*process\s*\.\s*env|import\s*\.\s*meta\s*\.\s*env|Bun\s*\.\s*env)`;
const FALLBACK = /^!?(?:\s*\))*\s*(?:\?\?|\|\||&&|[!=]==?|\?(?!\.))/; // Number(process.env.PORT) || 3000, X === 'a', X ? a : b
const VITE = new Set(['MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL']); // import.meta.env has these without any .env file

function javascript(src) {
  const { code } = src;
  const aliases = [...code.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;\n]+)?=\s*${ENV}\s*(?=[;,\n)]|$)`, 'g'))].map((m) => m[1]);
  const read = (pattern, onlyUpperCase) => {
    for (const m of code.matchAll(pattern)) {
      let end = m.index + m[0].length;
      let name = m[1];
      if (!name) {
        const string = stringValue(src, src.code.indexOf('[', end - 1) + 1 + /^\s*/.exec(code.slice(end))[0].length);
        if (!string) { src.dynamic++; continue; }
        name = string.value;
        end = code.indexOf(']', string.end) + 1;
      }
      const after = code.slice(end, end + 60);
      if (/^\s*=(?![=>])/.test(after) || /^\s*\(/.test(after) || (onlyUpperCase && !/^[A-Z][A-Z\d_]*$/.test(name))) continue; // written, or a method call
      if (/\bdelete\s+$/.test(code.slice(Math.max(0, m.index - 10), m.index))) continue;
      if (m[0].startsWith('import') && VITE.has(name)) continue;
      const tested = /\b(?:if|while)\s*\(\s*$/.test(code.slice(Math.max(0, m.index - 12), m.index)) && /^\s*\)/.test(after); // if (process.env.DEBUG)
      add(src, name, m.index, tested || FALLBACK.test(after));
    }
  };
  read(new RegExp(String.raw`${ENV}\s*(?:\?\.\s*|!?\.\s*)([\w$]+)`, 'g'));
  read(new RegExp(String.raw`${ENV}\s*(?:\?\.\s*)?\[`, 'g'));
  for (const alias of aliases) read(new RegExp(String.raw`(?<![.\w$])${alias.replace(/\$/g, '\\$')}\s*\??\.\s*([\w$]+)`, 'g'), true);

  for (const m of code.matchAll(new RegExp(String.raw`\{([^{}]*)\}\s*(?::[^=;]+)?=\s*${ENV}(?!\s*\??[.[])`, 'g'))) {
    for (const part of splitList(m[1])) {
      const property = /^\s*([\w$]+)/.exec(part.text);
      if (property) add(src, property[1], m.index + 1 + part.index + property[0].length - 1, /=/.test(part.text));
    }
  }
  for (const m of code.matchAll(/\bDeno\s*\.\s*env\s*\.\s*get\s*\(\s*/g)) {
    const string = stringValue(src, m.index + m[0].length);
    if (string) add(src, string.value, m.index, FALLBACK.test(code.slice(string.end).replace(/^\s*\)/, '').slice(0, 60)));
    else src.dynamic++;
  }
  schema(src);
}

// zod, valibot, envalid, t3-env: the names are the keys of a schema that is applied to process.env.
function schema(src) {
  const { code } = src;
  if (!new RegExp(String.raw`\b(?:parse|safeParse|parseAsync|cleanEnv|validate|validateSync)\s*\([^;]{0,200}?${ENV}|\bcreateEnv\s*\(`).test(code)) return;
  for (const m of code.matchAll(/(?<=[{,]\s*)([A-Z][A-Z\d_]{2,})\s*:\s*(?=[\w$.]+\s*\()/g)) {
    const value = code.slice(m.index, endOfEntry(code, m.index));
    add(src, m[1], m.index, /\.\s*(?:default|optional|nullish|catch|prefault)\s*\(|\boptional\s*\(|\bdefault\s*:/.test(value));
  }
}

function endOfEntry(code, i) {
  for (let depth = 0; i < code.length; i++) {
    if (/[([{]/.test(code[i])) depth++;
    else if (/[)\]}]/.test(code[i]) && --depth < 0) break;
    else if (code[i] === ',' && !depth) break;
  }
  return i;
}

function splitList(list) {
  const parts = [];
  let index = 0;
  for (const text of list.split(',')) { parts.push({ text, index }); index += text.length + 1; }
  return parts;
}

// --- Python -------------------------------------------------------------------------------------------------------

function python(src) {
  const { code } = src;
  // A bare `environ` is often the request of a WSGI application.
  const bare = (name) => (new RegExp(String.raw`^\s*from\s+os\s+import\b[^\n]*\b${name}\b`, 'm').test(code) ? '(?<![.\\w])' : '(?!)');
  const environ = String.raw`(?:\b_?os\s*\.\s*|${bare('environ')})environ`;
  const getenv = String.raw`(?:\b_?os\s*\.\s*|${bare('getenv')})getenv`;
  for (const m of code.matchAll(new RegExp(String.raw`${environ}\s*\[\s*`, 'g'))) {
    const string = stringValue(src, m.index + m[0].length);
    if (!string) { src.dynamic++; continue; }
    const after = code.slice(string.end, string.end + 20);
    if (/^\s*\]\s*=(?!=)/.test(after) || /\bdel\s+(?:os\s*\.\s*)?$/.test(code.slice(Math.max(0, m.index - 12), m.index))) continue;
    add(src, string.value, m.index, false);
  }
  calls(src, new RegExp(String.raw`(?:${environ}\s*\.\s*(?:get|pop|setdefault)|${getenv})\s*\(\s*`, 'g'), { orOperator: /^\s*(?:or\b|and\b|[!=]=|if\b)/, testedBy: /\b(?:if|elif|while|and|bool\s*\()\s*$/ });
  if (/^\s*(?:from|import)\s+decouple\b/m.test(code)) calls(src, /(?<![.\w])config\s*\(\s*/g, {});
  if (/^\s*(?:from|import)\s+environs?\b/m.test(code)) calls(src, /(?<![.\w])env(?:\s*\.\s*\w+)?\s*\(\s*/g, {});
  settingsClasses(src);
}

// pydantic-settings: `class Settings(BaseSettings): database_url: str` reads DATABASE_URL.
function settingsClasses(src) {
  const { code, text } = src;
  for (const m of code.matchAll(/^([ \t]*)class\s+\w+\s*\([^)]*\bBaseSettings\b[^)]*\)\s*:[^\n]*\n/gm)) {
    const start = m.index + m[0].length;
    const rest = code.slice(start);
    const end = start + (new RegExp(String.raw`^[ \t]{0,${m[1].length}}\S`, 'm').exec(rest)?.index ?? rest.length);
    const prefix = /\benv_prefix\s*=\s*["']([^"']*)["']/.exec(text.slice(start, end))?.[1] ?? '';
    const indent = /^[ \t]*(?=\S)/m.exec(rest)?.[0] ?? '';
    for (const field of code.slice(start, end).matchAll(new RegExp(String.raw`^${indent}([a-zA-Z]\w*)[ \t]*:(?!=)([^\n]*)`, 'gm'))) {
      if (/\bClassVar\b/.test(field[2]) || field[1] === 'model_config') continue;
      const value = /=\s*(.*)$/.exec(field[2])?.[1].trim();
      const alias = /\b(?:validation_alias|alias|env)\s*=\s*["'](\w+)["']/.exec(text.slice(start + field.index, start + field.index + field[0].length));
      const required = value === undefined || /^\.\.\.|^Field\s*\(\s*(?:\.\.\.|\)|(?!default|.*\bdefault)\w+\s*=)/.test(value);
      add(src, alias?.[1] ?? (prefix + field[1]).toUpperCase(), start + field.index, !required);
    }
  }
}

// --- Languages where a function call with the name is all there is --------------------------------------------------

const JAVA = [[/\bSystem\s*\.\s*getenv\s*\(\s*/g, { orOperator: /^\s*\?:/ }]];
const CALLS = {
  csharp: [[/\bEnvironment\s*\.\s*GetEnvironmentVariable\s*\(\s*/g, { orOperator: /^\s*(?:\?\?|\?(?!\.)|[!=]=|is\b)/, secondIsDefault: false }]],
  go: [[/\bos\s*\.\s*Getenv\s*\(\s*/g, { orOperator: /^\s*[!=]=/ }], [/\bos\s*\.\s*LookupEnv\s*\(\s*/g, { orOperator: /^/ }]],
  java: JAVA, kotlin: JAVA, scala: JAVA,
  rust: [[/\benv\s*::\s*var(?:_os)?\s*\(\s*/g, { orOperator: /^\s*\.\s*(?:unwrap_or|ok\s*\(|is_ok|is_err)/ }], [/\benv!\s*\(\s*/g, { secondIsDefault: false }], [/\boption_env!\s*\(\s*/g, { orOperator: /^/ }]],
  ruby: [[/\bENV\s*(?:\[|\.\s*fetch\s*\(?)\s*/g, { orOperator: /^\s*(?:\|\||\{|do\b|==)/ }]],
  php: [[/\$_(?:ENV|SERVER)\s*\[\s*/g, { orOperator: /^\s*\?[?:]/, upperOnly: true }], [/(?<![\w>:$])(?:getenv|env)\s*\(\s*/g, { orOperator: /^\s*(?:\?[?:]|\|\|)/, upperOnly: true }]],
};

function calls(src, pattern, { orOperator = /(?!)/, testedBy = /(?!)/, secondIsDefault = true, upperOnly = false }) {
  const { code } = src;
  for (const m of code.matchAll(pattern)) {
    const string = stringValue(src, m.index + m[0].length);
    if (!string) {
      if (!/^[)\]]/.test(code.slice(m.index + m[0].length))) src.dynamic++;
      continue;
    }
    if (upperOnly && !/^[A-Z][A-Z\d_]*$/.test(string.value)) continue;
    const rest = code.slice(string.end, string.end + 400);
    const end = /^[^()[\]]*[)\]]/.exec(rest)?.[0].length ?? 0;
    if (/^\s*\]\s*=(?![=>])/.test(rest)) continue; // written
    const second = /^\s*,\s*(?!None\s*\)|cast\s*=[^,)]*\))\S/.test(rest);
    const tested = testedBy.test(code.slice(Math.max(0, m.index - 12), m.index));
    add(src, string.value, m.index, tested || (secondIsDefault && second) || (/^\s*[)\]]/.test(rest) && orOperator.test(rest.slice(end))));
  }
}
