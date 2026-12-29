# Под нагрузкой

Интерактивный курс по бэкенду на .NET: потоки, Postgres, Redis, Kafka, GraphQL, микросервисы, паттерны, масштабирование и system design. Все темы разбираются на одной системе, продаже билетов на концерт.

C# и Postgres работают прямо в браузере, без сервера: Roslyn и .NET 10 собраны в WebAssembly с настоящими потоками, база это PGlite. Прогресс хранится в браузере, его можно выгрузить в файл.

## Запуск

```bash
npm install
npm run dev
```

## Проверки

| Команда | Что проверяет |
|---|---|
| `npm test` | разбор уроков, повторение, прогресс, модели симуляторов |
| `npm run build` | формат уроков, типы, сборка |
| `npm run check:lessons` | каждый пример и каждое задание: эталон проходит, заготовка нет |
| `npm run check:ui` | сценарии сайта в Chrome, как на GitHub Pages: без особых заголовков, из подпапки |
| `npm run check:links` | внешние источники открываются |

Для `check:lessons` и `check:ui` нужен установленный Google Chrome.

## Как добавить главу

1. Создай `content/lessons/<id>.md`. Идентификатор возьми из `content/course.mjs`, формат описан в начале `tools/parse-lesson.mjs`.
2. `npm run build`, затем `npm run check:lessons -- <id>`.

## Что где

- `content/` уроки, термины, учебные базы
- `src/engines/` запуск C# и SQL, `src/sims/` симуляторы, `src/blocks/` части урока
- `runner/` исполнитель C#, готовая сборка лежит в `public/cs`. Пересобрать: `npm run runner`, нужен .NET 10 SDK с `wasm-tools`
- `docs/epics/` модель, решения, план и контракты
