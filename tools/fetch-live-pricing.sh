#!/usr/bin/env bash
# Download the live /admin/prices settings (the hudsoncnc.com/api/pricing response) to a file, through GitHub.
# Starts the "Pricing snapshot" Action so the copy is fresh, waits for it, then reads data/pricing-live.json from the
# pricing-snapshot branch. If the Action can't be started, it falls back to the last weekly snapshot and says how old it is.
#   tools/fetch-live-pricing.sh [OUT]        (default OUT: ./pricing-live.json)
# Then: node tools/quote.mjs --settings OUT ...
set -uo pipefail
REPO=mattjrogers-git/hudsoncnc
WF=pricing-snapshot.yml
OUT=${1:-pricing-live.json}

fresh=""
# Straight from the site when this machine can reach it (not from Claude's workspace unless hudsoncnc.com is an allowed domain).
if curl -fsS -m 15 -H 'cache-control: no-cache' https://hudsoncnc.com/api/pricing -o "$OUT.tmp" 2>/dev/null \
   && node -e "process.exit(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).schema==='hvcnc-pricing/1'?0:1)" "$OUT.tmp" 2>/dev/null; then
  mv "$OUT.tmp" "$OUT"; echo "Live prices read straight from hudsoncnc.com/api/pricing. Wrote $OUT" >&2; exit 0
fi
rm -f "$OUT.tmp"
before=$(gh run list -R "$REPO" --workflow "$WF" --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId // 0' 2>/dev/null || echo 0)
if gh workflow run "$WF" -R "$REPO" --ref main >/dev/null 2>&1; then
  id=""
  for _ in $(seq 1 20); do
    sleep 2
    id=$(gh run list -R "$REPO" --workflow "$WF" --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId // 0' 2>/dev/null || echo 0)
    [ -n "$id" ] && [ "$id" != "$before" ] && [ "$id" != 0 ] && break
    id=""
  done
  if [ -n "$id" ]; then
    for _ in $(seq 1 60); do
      read -r st concl < <(gh run view "$id" -R "$REPO" --json status,conclusion --jq '"\(.status) \(.conclusion)"' 2>/dev/null || echo "unknown x")
      [ "$st" = completed ] && break
      sleep 3
    done
    if [ "$st" = completed ] && [ "$concl" = success ]; then fresh="yes"
    else echo "WARNING: the snapshot run $id ended '$st $concl'; using the last saved snapshot." >&2; fi
  else echo "WARNING: started the snapshot but couldn't find its run; using the last saved snapshot." >&2; fi
else
  echo "WARNING: couldn't start the Pricing snapshot Action from here; using the last weekly snapshot." >&2
fi

if ! gh api -H 'Accept: application/vnd.github.raw' "repos/$REPO/contents/data/pricing-live.json?ref=pricing-snapshot" > "$OUT" 2>/dev/null; then
  echo "ERROR: no pricing snapshot on the pricing-snapshot branch yet." >&2; exit 1
fi
when=$(gh api "repos/$REPO/commits?sha=pricing-snapshot&path=data/pricing-live.json&per_page=1" --jq '.[0].commit.committer.date' 2>/dev/null)
saved=$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).updated||'never')}catch{console.log('?')}" "$OUT")
if [ -n "$fresh" ]; then echo "Live prices checked just now (snapshot last changed $when); last saved on /admin/prices $saved. Wrote $OUT" >&2
else echo "Prices as of the snapshot taken $when (last saved on /admin/prices $saved). Wrote $OUT" >&2; fi
