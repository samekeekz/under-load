#!/bin/sh
# Собирает сайт и выкладывает его в ветку gh-pages (GitHub Pages). Запуск: npm run deploy
# Перед сборкой прогоняет проверки: сломанный урок наружу не уходит.
set -e
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || { echo "Есть незакоммиченные правки, сначала закоммить их"; exit 1; }
# Каждая проверка отдельной строкой: в цепочке через && упавшая проверка не останавливает скрипт.
npm run build
npm test & tests=$!
npm run check:ui
wait $tests
npm run check:breaks
npm run check:lessons
touch dist/.nojekyll
index="$PWD/.build/pages-index"
mkdir -p .build && rm -f "$index"
tree=$(cd dist && GIT_DIR=../.git GIT_WORK_TREE=. GIT_INDEX_FILE="$index" sh -c 'git add -A -f . && git write-tree')
git fetch -q origin gh-pages 2>/dev/null && parent="-p $(git rev-parse FETCH_HEAD)" || parent=""
commit=$(git commit-tree "$tree" $parent -m "Сборка сайта из $(git rev-parse --short HEAD)")
git -c http.postBuffer=524288000 push origin "$commit:refs/heads/gh-pages"
