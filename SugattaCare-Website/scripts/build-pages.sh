#!/bin/sh
set -eu

rm -rf dist
mkdir -p dist

cp index.html instagram-demo.html whatsapp-demo.html _headers dist/
cp -R css js assets dist/

echo "Cloudflare Pages output created in dist/"
