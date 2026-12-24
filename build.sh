#!/usr/bin/env bash
# デモサイトを組み立てる → dist/（そのまま静的なサーバーに置ける。Git に入れない）
# 元にする本体は、GitHub に公開した版（下の commit）だけ。要る物：Docker・git・curl
set -euo pipefail
cd "$(dirname "$0")"
PYODIDE=314.0.8
PYODIDE_SHA=${PYODIDE_SHA:-$(cat pyodide.sha256)}
APP_REPO=https://github.com/nagakou777/lab-achievement-reports
APP_COMMIT=673defe            # 公開版 V1.1
PRESENCE_REPO=https://github.com/nagakou777/lab-presence
PRESENCE_COMMIT=83098ed       # 公開版
NODE_IMAGE=node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
PY_IMAGE=python:3.14-slim@sha256:6d1ef73b35eb9aa9e2e268517bc82e2e8ec7a74dbac397b46c70b020331084d0
CACHE=${CACHE:-$HOME/.cache/lab-systems-demo}   # 読み込んだ部品の控え
DIST=${DIST:-$PWD/dist}

mkdir -p "$CACHE/dl" "$DIST"
tar="$CACHE/dl/pyodide-core-$PYODIDE.tar.bz2"
[ -f "$tar" ] || curl -fsSL -o "$tar" "https://github.com/pyodide/pyodide/releases/download/$PYODIDE/pyodide-core-$PYODIDE.tar.bz2"
echo "$PYODIDE_SHA  $tar" | sha256sum -c --quiet

source_of() {   # 公開した本体の控え（無ければ取ってくる）。source_of <URL> <commit> → 控えの場所
  local at="$CACHE/src/$(basename "$1")"
  [ -d "$at" ] || git clone -q "$1" "$at"
  git -C "$at" cat-file -e "$2^{commit}" 2>/dev/null || git -C "$at" fetch -q origin
  echo "$at"
}
app_src=$(source_of "$APP_REPO" "$APP_COMMIT"); presence_src=$(source_of "$PRESENCE_REPO" "$PRESENCE_COMMIT")

work=$(mktemp -d "$CACHE/build.XXXX"); trap 'rm -rf "$work"' EXIT
tar xjf "$tar" -C "$work"
mkdir "$work/app"
mkdir "$work/presence" "$work/presence-app"
git -C "$presence_src" archive "$PRESENCE_COMMIT" backend config db LICENSE | tar x -C "$work/presence-app"
git -C "$app_src" archive "$APP_COMMIT" web lab.example.json LICENSE | tar x -C "$work/app"

# 在室管理：本体を束ねる。部品は lock の版で入れ、lock が同じなら前の物を使う
tool="$CACHE/presence-tool-$(cat apps/presence/server/package-lock.json "$work/presence-app/backend/package-lock.json" | sha256sum | cut -c1-12)"
if [ ! -f "$tool/ok" ]; then
  rm -rf "$tool"; mkdir -p "$tool/app"
  cp apps/presence/server/package*.json "$tool/"; cp "$work/presence-app/backend/"package*.json "$tool/app/"
  docker run --rm --network bridge -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$tool:/t" "$NODE_IMAGE" \
    sh -c 'cd /t && npm ci --ignore-scripts --no-audit --no-fund && cd app && npm ci --omit=dev --ignore-scripts --no-audit --no-fund'
  touch "$tool/ok"
fi
docker run --rm --network none -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/apps/presence/server:/src:ro" -v "$tool:/tool:ro" -v "$work:/work" "$NODE_IMAGE" sh -c '
  mkdir /tmp/b && cp -r /src/. /tmp/b/ && ln -s /tool/node_modules /tmp/b/node_modules && ln -s /tool/app/node_modules /work/presence-app/backend/node_modules
  cd /tmp/b && node build.mjs /work/presence-app /work/presence && rm /work/presence-app/backend/node_modules'

docker run --rm --network bridge -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD:/src:ro" -v "$work:/work" -v "$CACHE/dl:/dl" "$PY_IMAGE" \
  python /src/build.py "$PYODIDE" "$APP_COMMIT" "$PRESENCE_COMMIT"
rm -rf "${DIST:?}"/*
cp -r "$work/out/." "$DIST/"
du -sh "$DIST"
