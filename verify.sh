#!/usr/bin/env bash
set -euo pipefail
base=https://raw.githubusercontent.com/chester-hill-solutions/cf-opencode/75d2f81e8458db0871c42ee4554e26510b5d8294/tools/vendor
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

bun run build
compare() {
  local name=$1 file="chester-hill-solutions-$1-$2.tgz"
  curl -fsSL "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && printf '%s  %s\n' "$3" "$file" | shasum -a 256 -c -)
  mkdir "$tmp/$name"
  tar -xzf "$tmp/$file" -C "$tmp/$name" package/dist
  diff -qr "$tmp/$name/package/dist" "packages/$name/dist"
  echo "$name $2: identical dist"
}

compare app-origin 0.2.0 272d7e3c50c6d4630ce0f8095c2f3e422224eb77e2863e71c87a80f9d595bb2a
compare auth 0.16.0 ddf51b8e023aa8bab974d919aaf0be32f14422d18536b38ebdbb4dee458f8145
compare auth-d1 0.11.1 f75751209413d816b7556f3ff47435d4eea56353cb19430d0ffc873327e793f0
