#!/bin/bash
cd "$(dirname "$0")"
if [ ! -d "node_modules/express" ]; then
  echo "A instalar pacotes gratuitos pela primeira vez..."
  npm install --no-audit --no-fund
fi
node server.js
