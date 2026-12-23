# envgap

![envgap: Environment variables nobody told you about](docs/cover.svg)

**The assistant added `process.env.REDIS_URL` to the code and never told anyone. The next person to clone the project finds out from a crash.**

[Русская версия](README.ru.md)

envgap compares the environment variables your project reads with the ones listed in `.env.example`.

```console
$ npx github:cacawaca/envgap
Missing in .env.example
  API_TOKEN          app/settings.py:4  (optional)
  POSTGRES_PASSWORD  docker-compose.yml:7
  REDIS_URL          src/config.ts:5
  SMTP_PASSWORD      src/config.ts:10
  STRIPE_SECRET_KEY  src/config.ts:4  (set in your local .env)
...
Declared, but nothing reads it
  OLD_FEATURE        .env.example:4

Declared twice (most loaders use the last one)
  PORT               .env.example:2, .env.example:5

Read by a GitHub workflow that never sets it (env.NAME)
  DEPLOY             .github/workflows/ci.yml:7

Read without a default: DATABASE_URL, JWT_KEY, POSTGRES_PASSWORD, REDIS_URL, ...
GitHub Actions secrets and variables to set in the repository: NPM_TOKEN
1 lookup by a computed name could not be checked.
16 gaps (6 files checked)
```

**Values are never printed.** The parser returns only names and line numbers, also for your real `.env`, so the output is safe to paste into a chat or an issue. No dependencies, no network. Needs Node.js 20 or newer.

## Usage

```bash
npx github:cacawaca/envgap              # check the current folder
npx github:cacawaca/envgap --write      # add the missing names to .env.example
```

`--write` appends names without values and says where each one is used. It creates `.env.example` when there is none, and never touches `.env`:

```
# Used in src/config.ts:5
REDIS_URL=

# Used in src/config.ts:7 (optional)
SENTRY_DSN=
```

## Where it looks

| Source | What is understood |
| :- | :- |
| JavaScript, TypeScript, Vue, Svelte | `process.env.X`, `["X"]`, destructuring with defaults, `const env = process.env`, `import.meta.env`, `Deno.env.get`, `Bun.env`, zod and envalid schemas applied to `process.env` |
| Python | `os.environ`, `os.getenv`, decouple, environs, django-environ, pydantic `BaseSettings` with `env_prefix` |
| C#, Go, Java, Kotlin, Rust, Ruby, PHP | the standard call, for example `os.Getenv("X")` or `Environment.GetEnvironmentVariable("X")` |
| Docker Compose | `${X}`, `${X:-default}`, `${X:?error}`, names passed through under `environment:` |
| GitHub Actions | `secrets.X`, `vars.X`, and `env.X` that no `env:` block defines |

`(optional)` means that the code has a default (`?? 3000`, `os.getenv("X", "")`) or only asks whether the variable is set. Names in comments and strings do not count, and neither do variables the code writes itself.

In a monorepo every `.env.example` answers for its own folder, and the one in the root for everything.

## Options

| Option | Effect |
| :- | :- |
| `--write` | add missing names to the example file |
| `--example <file>` | compare with this file instead of `.env.example`, `.env.sample`, `.env.template` and similar |
| `--ignore "A,LEGACY_*"` | leave out these names |
| `--json` | machine-readable output, also without values |

Exit codes: 0 no gaps, 1 gaps found, 2 bad usage or unreadable input. That makes it usable in CI.

## Limits

- Names computed at run time (`process.env[name]`) cannot be checked. They are counted in the report.
- `PATH`, `HOME`, `CI`, `NODE_ENV`, `GITHUB_*` and other variables that the system or the platform sets are left out.
- "Nothing reads it" is said carefully: a name is reported only when it appears in no other file of the project, and never for prefixes that libraries read on their own, such as `AWS_`, `OPENAI_` or `POSTGRES_`. Some dead entries therefore stay unnoticed.
- Variables read only by tests are not reported as missing.
- A commented line such as `# SMTP_HOST=` counts as documented.
- Shell scripts and Dockerfiles are only searched for mentions, not for missing variables.

## Related

[dotenv-linter](https://github.com/dotenv-linter/dotenv-linter) checks the `.env` files themselves (order, quotes, spaces) and compares them with each other. Use it for the files, and envgap to compare them with the code.

<!-- family -->
## More tools

Small, no dependencies, one job each.

| | |
| :- | :- |
| **Saving tokens** | [bigreads](https://github.com/cacawaca/bigreads) · [cachebreak](https://github.com/cacawaca/cachebreak) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Design** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Safety** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Code and agents** | [shiftbook](https://github.com/cacawaca/shiftbook) · [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Building AI apps** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [jsonmend](https://github.com/cacawaca/jsonmend) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Text and data** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

## License

MIT
