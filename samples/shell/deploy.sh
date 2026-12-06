#!/usr/bin/env bash
# Despliegue de ejemplo: compila, prueba y publica.
set -euo pipefail

log() {
  echo "[$(date +%H:%M:%S)] $*"
}

build() {
  log "Compilando"
  npm run build
}

run_tests() {
  log "Probando"
  if ! npm test; then
    fail "las pruebas fallaron"
  fi
}

fail() {
  log "ERROR: $1"
  exit 1
}

function publish {
  local version
  version="$(current_version)"
  log "Publicando $version"
  cat <<EOF > release.txt
build y run_tests ya pasaron
EOF
}

current_version() {
  node -p "require('./package.json').version"
}

build
run_tests && publish
