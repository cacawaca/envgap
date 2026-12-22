import { test } from 'node:test';
import assert from 'node:assert/strict';
import { langOf, lineFinder, scan, scanMarkup } from '../src/scanner.js';

// The invariants every tool relies on, plus the list of string literals found.
function literals(text, lang) {
  const { code, comments, strings } = scan(text, lang);
  assert.equal(code.length, text.length);
  assert.equal(code.replace(/[^\n]/g, ''), text.replace(/[^\n]/g, ''), 'line breaks move');
  for (const { start, end } of comments) assert.equal(code.slice(start, end).trim(), '');
  return strings.map(({ start, end }) => text.slice(start, end));
}

test('js: regex or division', () => {
  assert.deepEqual(literals('a = b / c / d; e = /[/"]\\/"/g; f(x) / 2 / "s"', 'jsx'), ['/[/"]\\/"/', '"s"']);
  assert.deepEqual(literals('if (x) /"/.test(y); x++ / 2; arr[0] / 1 / 2; return /\'/', 'jsx'), ['/"/', "/'/"]);
  assert.deepEqual(literals('const o = {} / 1 / 2; function f() {} /"/.exec(s)', 'jsx'), ['/"/']);
  assert.deepEqual(literals('total! / count / "a"', 'ts'), ['"a"']);
  assert.deepEqual(literals('for await (const x of y) /"/.test(x)', 'jsx'), ['/"/']);
  assert.deepEqual(literals('a.return / 2 / "x"', 'jsx'), ['"x"']);
});

test('js: nested templates and comments inside them', () => {
  const text = '`a ${b ? `}${"}"}` : c /* } */} "not a string" ` + "z"';
  assert.deepEqual(literals(text, 'jsx'), [text.slice(0, -6), '`}${"}"}`', '"}"', '"z"']);
  const { code } = scan('x = `{ ${ {a: 1} } }`', 'jsx');
  assert.equal(code.match(/\{/g).length, 1, 'only real braces stay');
  assert.deepEqual(literals('`\\${"a"}` + "b"', 'jsx'), ['`\\${"a"}`', '"b"']);
});

test('js: JSX text is not code', () => {
  assert.deepEqual(literals('return <p title="it\'s">Don\'t /* no */ {name + "x"} // text</p>; "end"', 'jsx'), ['"it\'s"', '"x"', '"end"']);
  assert.equal(scan('<a>it\'s // text</a>', 'jsx').comments.length, 0);
  assert.deepEqual(literals('const a = <><Foo.Bar x={<b>{"1"}</b>} {...p} /> \' </>; "2"', 'tsx'), ['"1"', '"2"']);
  assert.deepEqual(literals('const f = <T,>(x: T) => "a"; const g = <T extends U>(x: T) => \'b\'', 'tsx'), ['"a"', "'b'"]);
  assert.deepEqual(literals('if (a < b && c > d) x = "a"', 'jsx'), ['"a"']);
});

test('python: prefixes, triple quotes and f-strings', () => {
  assert.deepEqual(literals('x = r"\\" # "', 'python'), ['r"\\" # "']);
  assert.deepEqual(literals('a = """x "y" # no\n""" + b\'c\' # it\'s', 'python'), ['"""x "y" # no\n"""', "b'c'"]);
  assert.deepEqual(literals('f"{x["a"]:>{w}} {{no}} {y!r}" "b"', 'python'), ['f"{x["a"]:>{w}} {{no}} {y!r}"', '"a"', '"b"']);
  assert.deepEqual(literals('f"\\N{BULLET} {a}" "b"', 'python'), ['f"\\N{BULLET} {a}"', '"b"']);
  assert.match(scan('f"{name:>10} text"', 'python').code, /^f"\(name +\) +"$/);
});

test('c#: verbatim, interpolated and raw strings', () => {
  assert.deepEqual(literals('a = @"c:\\"; b = "x";', 'csharp'), ['@"c:\\"', '"x"']);
  assert.deepEqual(literals('a = @"say ""hi"""; b = \'"\'; c = \'\\\'\';', 'csharp'), ['@"say ""hi"""', "'\"'", "'\\''"]);
  assert.deepEqual(literals('$"{(a ? "}" : d["k"]),-5:N2} {{x}}"', 'csharp'), ['$"{(a ? "}" : d["k"]),-5:N2} {{x}}"', '"}"', '"k"']);
  assert.deepEqual(literals('$$"""{"a": {{b}} "" }""" + "c"', 'csharp'), ['$$"""{"a": {{b}} "" }"""', '"c"']);
  assert.deepEqual(literals('#region Don\'t\nx = "a";', 'csharp'), ['"a"']);
});

test('rust: lifetimes, chars, raw strings, nested comments', () => {
  assert.deepEqual(literals("fn f<'a>(x: &'a str) { let c = 'x'; let q = '\\''; }", 'rust'), ["'x'", "'\\''"]);
  assert.deepEqual(literals('r#"a "b" "# /* /* " */ " */ b"c"', 'rust'), ['r#"a "b" "#', 'b"c"']);
});

test('java, go and others', () => {
  assert.deepEqual(literals('s = """\n "a" \\""" b\n""" + \'"\' + "c";', 'java'), ['"""\n "a" \\""" b\n"""', "'\"'", '"c"']);
  assert.deepEqual(literals('a := `x\\` + "b" + \'"\'', 'go'), ['`x\\`', '"b"', "'\"'"]);
  assert.deepEqual(literals('val s = "${m["k"]}" + "b"', 'kotlin'), ['"${m["k"]}"', '"k"', '"b"']);
  assert.equal(scan('echo $# "${x#y}" # real', 'shell').comments.length, 1);
});

test('unterminated input never throws or changes the length', () => {
  for (const lang of ['jsx', 'tsx', 'python', 'csharp', 'java', 'go', 'rust', 'php', 'ruby', 'shell', 'perl', 'scss', 'html']) {
    for (const text of ['"', "'", '`${', '`${`', '/*', '/', '<a', '<a b={', 'f"{x', 'f"{x:{', '$"{a:', '$$"""{{', 'r#"', '\\', '"\\', '"""', '<<EOF\n', '<<EOF\n#{', '<<EOF\n\\\nEOF', '"$(', '$(<<A\nA', 'url(', '<!--', '{}}}', '']) literals(text, lang);
  }
  for (const [unit, lang] of [['"$(', 'shell'], ['"#{', 'ruby'], ['`${', 'jsx'], ['<<~A #{\n', 'ruby']]) literals(unit.repeat(5000), lang);
});

test('helpers', () => {
  assert.equal(langOf('a\\b\\C.TSX'), 'tsx');
  assert.equal(langOf('Makefile'), null);
  const lineAt = lineFinder('a\r\nb\n\nc');
  assert.deepEqual([0, 2, 3, 5, 6].map(lineAt), [1, 1, 2, 3, 4]);
});

test('vue and svelte: script contents keep their offsets, markup is only searched for comments', () => {
  const text = "<!-- it's --><p>don't // x</p>\n<script setup>\n// note\nconst a = '</p>'\n</script>\n<style>a{}</style>";
  const { code, comments, strings } = scanMarkup(text);
  assert.equal(code.length, text.length);
  assert.deepEqual(comments.map((c) => text.slice(c.start, c.end)), ["<!-- it's -->", '// note']);
  assert.deepEqual(strings.map((s) => text.slice(s.start, s.end)), ["'</p>'"]);
  assert.match(code, /const a = /);
  assert.doesNotMatch(code, /style|don/);
});

const commentsIn = (text, lang) => scan(text, lang).comments.map((c) => text.slice(c.start, c.end));

test('heredoc bodies are text in shell, Ruby, PHP and Perl', () => {
  assert.deepEqual(commentsIn("cat <<EOF > a.py # one\n# don't\n  EOF\nEOF\n# two\n", 'shell'), ['# one', '# two']);
  assert.deepEqual(commentsIn("cat <<A <<-'B'\n# no\nA\n\t# no\n\tB\n# yes\n", 'shell'), ['# yes']);
  assert.deepEqual(commentsIn('x="$(cat <<\'EOF\'\n# a "quote\nEOF\n)" # yes\n', 'shell'), ['# yes']);
  assert.deepEqual(commentsIn("x = <<~SQL + 'a'\n  # it's\nSQL\n# yes\n", 'ruby'), ['# yes']);
  assert.deepEqual(commentsIn("<?php $x = <<<HTML\n# it's\n  HTML;\n# yes\n", 'php'), ['# yes']);
  assert.deepEqual(commentsIn("print <<EOF;\r\n# it's\r\nEOF\r\n# yes\r\n", 'perl'), ['# yes']);
});

test('code interpolated in a heredoc stays code, unless the terminator is quoted', () => {
  assert.match(scan("a = <<~SQL\n  x #{ENV['A']}\nSQL\n", 'ruby').code, /\(ENV\[' '\]\)/);
  assert.doesNotMatch(scan("a = <<~'SQL'\n  x #{ENV['A']}\nSQL\n", 'ruby').code, /ENV/);
  assert.match(scan("<?php $a = <<<X\n {$_ENV['A']}\nX;", 'php').code, /\(\$_ENV\[' '\]\)/);
});

test('shifts, here-strings and singleton classes are not heredocs', () => {
  assert.deepEqual(commentsIn('x=$((1<<SIZE)) # one\n# two\ncat <<<word\n# three\n', 'shell'), ['# one', '# two', '# three']);
  assert.deepEqual(commentsIn('class A << self\n# one\nend\nlist <<ITEM\n# two\n', 'ruby'), ['# one', '# two']);
  assert.deepEqual(commentsIn('<?php $a = 1 << SIZE;\n# one\nSIZE;\n', 'php'), ['# one']);
});

test('a backslash does not escape inside single quotes of a shell', () => {
  assert.deepEqual(commentsIn("echo 'x\\'\n# one\necho 'y'\n", 'shell'), ['# one']);
  assert.deepEqual(commentsIn("echo it\\'s # one\n# two's\n", 'shell'), ['# one', "# two's"]);
  // It does in $'...', in double quotes and in Perl.
  assert.deepEqual(commentsIn("echo $'a\\' # no' # yes\n", 'shell'), ['# yes']);
  assert.deepEqual(commentsIn('echo "a\\" # no" # yes\n', 'shell'), ['# yes']);
  assert.deepEqual(commentsIn("$x = 'a\\' # no'; # yes\n", 'perl'), ['# yes']);
});

test('an unquoted url() in SCSS is not a comment', () => {
  assert.deepEqual(commentsIn('a { b: url(http://x.y/z.png); } // one\n@import url(//x.y/a.css); // two\n', 'scss'), ['// one', '// two']);
  assert.deepEqual(commentsIn('a { b: url("http://x"); } // one\n// url(x)\n', 'scss'), ['// one', '// url(x)']);
});
