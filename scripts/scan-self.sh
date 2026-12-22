#!/bin/sh
# Runs the tests with coverage, then a SonarQube Cloud analysis of this repo (token from .env.local).
set -eu
cd "$(dirname "$0")/.."
SONAR_TOKEN=$(grep '^SONAR_TOKEN=' .env.local | cut -d= -f2- | tr -d '"')
export SONAR_TOKEN
npm run test:coverage
npx -y @sonar/scan -Dsonar.host.url=https://sonarcloud.io -Dsonar.qualitygate.wait=true "$@"
