# envgap

![envgap: переменные окружения, о которых забыли сказать](docs/cover.svg)

**Ассистент добавил в код `process.env.REDIS_URL` и никому об этом не сказал. Следующий, кто склонирует проект, узнает о переменной из ошибки при запуске.**

[English version](README.md)

envgap сравнивает переменные окружения, которые читает проект, с тем, что записано в `.env.example`.

```console
$ npx github:cacawaca/envgap
Missing in .env.example
  API_TOKEN          app/settings.py:4  (optional)
  POSTGRES_PASSWORD  docker-compose.yml:7
  REDIS_URL          src/config.ts:5
  STRIPE_SECRET_KEY  src/config.ts:4  (set in your local .env)
...
Declared, but nothing reads it
  OLD_FEATURE        .env.example:4

Declared twice (most loaders use the last one)
  PORT               .env.example:2, .env.example:5

Read without a default: DATABASE_URL, JWT_KEY, POSTGRES_PASSWORD, REDIS_URL, ...
GitHub Actions secrets and variables to set in the repository: NPM_TOKEN
16 gaps (6 files checked)
```

**Значения никогда не печатаются.** Из файлов, включая ваш настоящий `.env`, берутся только имена и номера строк, поэтому вывод можно спокойно вставить в чат или в issue. Без зависимостей и без сети. Нужен Node.js 20 или новее.

## Как пользоваться

```bash
npx github:cacawaca/envgap              # проверить текущую папку
npx github:cacawaca/envgap --write      # дописать недостающие имена в .env.example
```

`--write` добавляет имена без значений и указывает, где они используются. Если `.env.example` нет, он будет создан. Сам `.env` не меняется никогда:

```
# Used in src/config.ts:5
REDIS_URL=

# Used in src/config.ts:7 (optional)
SENTRY_DSN=
```

## Где он ищет

| Источник | Что понимает |
| :- | :- |
| JavaScript, TypeScript, Vue, Svelte | `process.env.X`, `["X"]`, деструктуризацию со значениями по умолчанию, `const env = process.env`, `import.meta.env`, `Deno.env.get`, `Bun.env`, схемы zod и envalid для `process.env` |
| Python | `os.environ`, `os.getenv`, decouple, environs, django-environ, pydantic `BaseSettings` с `env_prefix` |
| C#, Go, Java, Kotlin, Rust, Ruby, PHP | стандартный вызов, например `os.Getenv("X")` или `Environment.GetEnvironmentVariable("X")` |
| Docker Compose | `${X}`, `${X:-default}`, `${X:?error}`, имена без значения в `environment:` |
| GitHub Actions | `secrets.X`, `vars.X` и `env.X`, которые не заданы ни в одном блоке `env:` |

Пометка `(optional)` значит, что в коде есть значение по умолчанию (`?? 3000`, `os.getenv("X", "")`) или код только проверяет, задана ли переменная. Имена в комментариях и строках не считаются, переменные, которые код записывает сам, тоже.

В монорепозитории каждый `.env.example` отвечает за свою папку, а корневой - за весь проект.

## Параметры

| Параметр | Что делает |
| :- | :- |
| `--write` | дописывает недостающие имена в файл-образец |
| `--example <файл>` | сравнивает с этим файлом вместо `.env.example`, `.env.sample`, `.env.template` и подобных |
| `--ignore "A,LEGACY_*"` | пропускает эти имена |
| `--json` | вывод для скриптов, тоже без значений |

Коды возврата: 0 - всё совпадает, 1 - есть расхождения, 2 - ошибка в параметрах или файл не читается. Подходит для CI.

## Ограничения

- Имена, которые вычисляются во время работы (`process.env[name]`), проверить нельзя. Их число указано в отчёте.
- `PATH`, `HOME`, `CI`, `NODE_ENV`, `GITHUB_*` и другие переменные, которые задаёт система или платформа, пропускаются.
- «Никто не читает» говорится с осторожностью: только если имени нет ни в одном другом файле проекта. Для префиксов, которые библиотеки читают сами (`AWS_`, `OPENAI_`, `POSTGRES_`), это не говорится вообще, поэтому часть лишних строк останется незамеченной.
- Переменные, которые читают только тесты, не считаются недостающими.
- Закомментированная строка вида `# SMTP_HOST=` считается описанием переменной.
- В shell-скриптах и Dockerfile ищутся только упоминания, недостающие переменные там не ищутся.

## Похожие инструменты

[dotenv-linter](https://github.com/dotenv-linter/dotenv-linter) проверяет сами файлы `.env` (порядок, кавычки, пробелы) и сравнивает их между собой. Он нужен для файлов, а envgap - чтобы сравнить их с кодом.

<!-- family -->
## Другие инструменты

Маленькие, без зависимостей, каждый делает одно дело.

| | |
| :- | :- |
| **Экономия токенов** | [bigreads](https://github.com/cacawaca/bigreads) · [cachebreak](https://github.com/cacawaca/cachebreak) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Дизайн** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Безопасность** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Код и агенты** | [shiftbook](https://github.com/cacawaca/shiftbook) · [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Разработка ИИ-приложений** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [jsonmend](https://github.com/cacawaca/jsonmend) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Тексты и данные** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

Лицензия: MIT
