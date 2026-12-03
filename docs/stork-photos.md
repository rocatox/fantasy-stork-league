# Stork profile photographs

Local review completed on December 2, 2026 against all 190 birds returned by the public roster, including birds outside the eligible pool. The Animal Tracker portal was searched by ring, transmitter ID, or name. Profile identity and individual photo captions were checked before choosing a portrait.

| Result | Birds |
| --- | ---: |
| Selected real photograph | 73 |
| Matched profile, no photographs | 97 |
| Photographs present, no selected portrait | 11 |
| No matching profile found | 9 |

There were 578 image references across 84 profiles. 576 originals were downloaded unchanged; two returned HTTP 403. Images were inspected visually. Maps, remains, and extremely distant or unusable views were excluded. A photograph appearing under both Larissa and Uli remains excluded because its identity was conflicting.

After reviewing the exclusions, the project owner approved 23 additional crops, accepting group photographs, partially obscured heads, and moderately distant views. Group crops focus on the clearest bird without claiming independently confirmed individual identity. Cheine 2's observer expressed uncertainty about which bird was the target; Schweizerried 2's caption describes offspring. These owner-approved exceptions and other selection notes are retained in the provenance record. The exact approved crop files were added without recropping.

The selected photos were cropped and resized with Pillow 13.0.0, with EXIF orientation applied, to 384 × 384 WebP (quality 88). There was no generative editing. The 73 outputs total 1,805,610 bytes (about 1.72 MiB). Original downloads and full observation text remain in the local review workspace rather than the application repository.

## Application behavior

`data/bird-photos.json` maps each existing bird ID to its selected profile submission, photographer credit where available, and Animal Tracker profile. Generated portrait allocation is unchanged. `lib/portrait-source.mjs` supplies profiles, lists, scout preloading, and selected map markers from the same catalog. Real photos use square-image map geometry; generated portraits retain their existing circular metadata. A failed real-photo load falls back to the bird's generated portrait where available.

The attribution section thanks credited photographers and provides an expandable list linking each photographed bird to its source profile. Initials such as AJ are retained as credited; unknown photographer names are not inferred. A photo's presence does not imply current eligibility or that it was taken recently.

## Review records

- `stork-photo-inventory.json`: all 190 bird identities, source profiles where found, review outcomes, and counts of image references listed by the portal. The two inaccessible references were not visually inspected.
- `stork-photo-provenance.json`: original image URL and SHA-256, oriented source dimensions, exact square crop box in pixels, output SHA-256, output path, credit, and review date for each selected photo.
- `../data/bird-photos.json`: the smaller application-facing catalog. Do not replace generated portrait files, because their numeric slots can be reassigned.

No general photo-reuse license was established during the portal review. The project owner directed preparation on their stated fair-use basis. This record does not describe the photos as licensed, establish permission from the photographers, or make a legal determination. Tracking-dataset licenses do not become photo licenses. No photographers were contacted.

## Suggested maintenance pace

Review photos quarterly, independently of the six-hour tracking sync. Start with new birds, unresolved profiles, and birds still using generated portraits. If the pool grows substantially, use a short monthly pass limited to new birds and up to 20 unresolved birds, with a full review every six months. This is a manual recommendation; no scheduled job has been added.

For each pass:

1. Refresh the complete roster, including ineligible retained birds. Match by ring/transmitter identity, not display name alone. Record the profile URL, check date, and outcome even when no photos are available.
2. Open the accompanying comment and inspect the full image for photographer credits. Group photos and partially obscured heads are acceptable: focus on the clearest bird and retain any individual-identity uncertainty in the provenance notes. Moderately distant views similar to approved candidates #453 and #537 are acceptable; exclude images with no usable bird view. Do not claim that a crop resolves uncertain identity.
3. Preserve the original bytes locally. Apply orientation, crop around the head with enough surrounding context, resize deterministically, and inspect both the square portrait and circular map rendering. Exclude faces of people where practical.
4. Add a content-hashed WebP under `public/stork-photos`, then update the ID catalog, provenance, and inventory. Preserve exact credits. Review replacement or removal requests by stable bird ID.
5. Run `node --test tests/portrait-source.test.mjs tests/bird-portraits.test.mjs`, `node tests/photo-portraits-ui.mjs`, and `npm run build`. Review the diff and generated screenshots before any publication.

Removing a catalog entry restores that bird's generated portrait on the next application release. Its associated photo credit should be removed from the application catalog at the same time; preserve the historical provenance record as appropriate for the project's recordkeeping policy.

## Local validation

- `npm test`: passed, including 233 unit tests and the additional storage, operational, notification, and season rehearsals.
- `npm run build`: passed; the existing large-chunk advisory remains.
- `node tests/photo-portraits-ui.mjs`: passed in isolated headless Edge. Verified matching HTML/SVG photo sources, switching to and from an unphotographed bird, individual credits, German translation, mobile overflow, and failed-photo fallback in both HTML and SVG.
- All 73 final square crops were visually reviewed; the additional 23 were also approved by the project owner. Desktop and mobile screenshots are generated under `.runner/photo-ui/` by the browser test.
- `git diff --check`: passed. These results describe validation before publication; deployment status is recorded separately in the release receipt.
