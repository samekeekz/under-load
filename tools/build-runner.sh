#!/bin/sh
# Собирает исполнитель C# (runner/) в public/cs. Нужен .NET SDK с добавкой wasm-tools.
# Свой SDK: DOTNET=/путь/к/dotnet npm run runner. Общий dotnet скрипт не меняет.
set -e
cd "$(dirname "$0")/.."
DOTNET=${DOTNET:-dotnet}
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
rm -rf .build/runner
"$DOTNET" build tools/fix-lock -c Release -o .build/fix-lock -v q
rm -rf runner/obj/Release
"$DOTNET" publish runner -c Release -o .build/runner -v q -p:FixLockTool="$PWD/.build/fix-lock/fix-lock.dll"
test -f runner/obj/Release/net10.0/linked/System.Private.CoreLib.dll.fixed || { echo "Lock в основной библиотеке не исправлен"; exit 1; }
rm -rf public/cs && mkdir -p public/cs/refs
cp -R .build/runner/wwwroot/. public/cs/
root=$(dirname "$(readlink -f "$(command -v "$DOTNET")")")
pack=$(ls -d "$root"/packs/Microsoft.NETCore.App.Ref/10.* | sort -V | tail -1)
ver=$(basename "$pack")
mkdir -p "public/cs/refs/$ver"
for n in System.Runtime System.Console System.Linq System.Linq.Expressions System.Linq.AsyncEnumerable System.Collections System.Collections.Concurrent System.Collections.Immutable System.Collections.Specialized System.ObjectModel System.Threading System.Threading.Thread System.Threading.ThreadPool System.Threading.Overlapped System.Threading.Tasks System.Threading.Tasks.Parallel System.Threading.Channels System.Text.Json System.Text.RegularExpressions System.Text.Encoding.Extensions System.Memory System.Runtime.Extensions System.Runtime.InteropServices System.Runtime.Numerics System.Security.Cryptography System.Diagnostics.DiagnosticSource System.Net.Http System.Net.Primitives System.ComponentModel System.ComponentModel.Primitives System.Diagnostics.Process; do
  cp "$pack/ref/net10.0/$n.dll" "public/cs/refs/$ver/"
done
web=$(ls -d "$root"/packs/Microsoft.AspNetCore.App.Ref/10.* | sort -V | tail -1)
for n in Microsoft.Extensions.DependencyInjection Microsoft.Extensions.DependencyInjection.Abstractions; do cp "$web/ref/net10.0/$n.dll" "public/cs/refs/$ver/"; done
node -e 'const fs=require("fs"),v=process.argv[1];fs.writeFileSync("public/cs/refs/list.json",JSON.stringify({dir:v,files:fs.readdirSync("public/cs/refs/"+v)}))' "$ver"
du -sh public/cs
