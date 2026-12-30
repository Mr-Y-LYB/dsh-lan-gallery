#!/usr/bin/env bash
# Called only after the protected signing job. No private key in this job.
set -euo pipefail
[[ "$GITHUB_REPOSITORY" == Mr-Y-LYB/dsh-lan-gallery && "$GITHUB_REF" == refs/heads/main ]]
[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ && "$CODE" =~ ^[1-9][0-9]{0,9}$ && "$EXPECTED_DIGEST" =~ ^[a-f0-9]{64}$ ]]
tag="android-$CODE"
apk="DSH-Gallery-$CODE.apk"
notes="android/releases/$CODE.md"
test -s "$notes"
version=$(head -n 1 "$notes")
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(\.[0-9]+)?$ ]]
echo "$EXPECTED_DIGEST  signed/$apk" | sha256sum --check
printf '%s  %s\n' "$EXPECTED_DIGEST" "$apk" > "signed/$apk.sha256"
repo="repos/$GITHUB_REPOSITORY"
tip=$(gh api "$repo/commits/main" --jq .sha)
[[ "$tip" == "$GITHUB_SHA" ]] || { echo 'Main advanced, start a new run'; exit 1; }
# Fail closed on API errors, drafts, existing tags or newer versions.
{
  gh api --paginate "$repo/tags?per_page=100" --jq '.[].name' || exit 1
  gh api --paginate "$repo/releases?per_page=100" --jq '.[].tag_name' || exit 1
} | python3 -c '
import re,sys
for line in sys.stdin:
    m=re.fullmatch(r"android-([1-9][0-9]*)",line.strip())
    if m and int(m[1]) >= int(sys.argv[1]):
        sys.exit("Android version already exists or is older than the last release")
' "$CODE"
gh release create "$tag" "signed/$apk" "signed/$apk.sha256" \
  --repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "Dshgallery $version" \
  --notes-file "$notes" --latest=false
gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json url,assets,isDraft,isPrerelease
