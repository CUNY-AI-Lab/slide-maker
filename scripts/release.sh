#!/usr/bin/env bash
# Releases the checked-out commit as the private Worker cail-slides. Doorway is its only way in.
# Needs a wrangler login for the CUNY AI Lab account, and a clean checkout of a pushed commit.
set -euo pipefail
cd "$(dirname "$0")/.."
sha="$(git rev-parse HEAD)"
test -z "$(git status --porcelain)" || { echo "Commit or remove your changes first."; exit 1; }
git fetch -q origin
test -n "$(git branch -r --contains "$sha")" || { echo "Push this commit first."; exit 1; }
secrets="$(mktemp)"
trap 'rm -f "$secrets"' EXIT
# Doorway's public signing keys. They are not secret; the Worker reads them from a secret binding.
node --input-type=module - "$secrets" <<'JS'
import { writeFileSync } from "node:fs";
import { CAIL_CANONICAL_ISSUER, loadIdentityVerifierConfig } from "@cuny-ai-lab/cail-identity";
const response = await fetch(`${CAIL_CANONICAL_ISSUER}/.well-known/jwks.json`);
if (!response.ok) throw new Error(`Doorway's keys could not be read (${response.status})`);
const jwks = await response.text();
for (const expectedAudience of ["cail:slides", "cail:gateway"]) {
  const result = await loadIdentityVerifierConfig({ jwks, issuer: CAIL_CANONICAL_ISSUER, expectedAudience, supportedIssuers: [CAIL_CANONICAL_ISSUER] });
  if (!result.ok) throw new Error("Doorway's keys do not make a valid verifier");
}
writeFileSync(process.argv[2], JSON.stringify({ CAIL_IDENTITY_JWKS: jwks }), { mode: 0o600 });
JS
npm run build
npx wrangler d1 migrations apply cail-slides --remote
npx wrangler deploy --strict --tag "$sha" --message "commit $sha" --secrets-file "$secrets"
npx wrangler deployments status
