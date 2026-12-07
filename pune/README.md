# NoiseMap Pune — Regional Pilot

This folder contains a separate regional-facing NoiseMap Pune experience. It does not replace the existing school-level homepage.

## Preview and deployment
The repository's GitHub Pages workflow must copy `pune/index.html` into the published artifact at `_site/pune/index.html`. This regional branch includes that workflow update. After the pull request is merged and the Pages workflow succeeds, open:
`https://team-fearless-rsm.github.io/NoiseMap/pune/`

Until then, the page exists only on the feature branch and is not publicly deployed.

## Initial proposed zones
- Shivajinagar — central-city / educational context
- Swargate — transport interchange context
- Hadapsar — commercial / residential context
- Kothrud — residential / commercial context
- Yerawada — institutional / transport corridor context

These are planning zones, not confirmed installations. Map markers are approximate area references, not approved sensor coordinates.

## Register the five planned zones in Firebase

The repository includes `pune/seed-zones.mjs`, an idempotent seed script for five planned location documents. It writes only to the `locations` collection, uses stable document IDs (`PUNE-SHIVAJINAGAR`, `PUNE-SWARGATE`, `PUNE-HADAPSAR`, `PUNE-KOTHRUD`, `PUNE-YERAWADA`), and deliberately leaves exact coordinates null until sites are approved. It does not create devices or observations.

Run it from a trusted computer with Node.js installed:

```bash
mkdir noisemap-seed && cd noisemap-seed
npm init -y
npm install firebase-admin
# Save pune/seed-zones.mjs into this folder
# Download a service-account key securely from Firebase Console > Project settings > Service accounts
# Keep the JSON key outside the Git repository and never share or commit it
export GOOGLE_APPLICATION_CREDENTIALS="/secure/path/noisemap-service-account.json"
export FIREBASE_PROJECT_ID="noisemap-a8609"
node seed-zones.mjs
```

On Windows PowerShell, set `$env:GOOGLE_APPLICATION_CREDENTIALS="C:\secure\noisemap-service-account.json"` and `$env:FIREBASE_PROJECT_ID="noisemap-a8609"`, then run `node seed-zones.mjs`. Confirm the Firebase project ID before running. Use a service account only on a trusted machine; never place its private key in website JavaScript or GitHub. The Admin SDK bypasses Firestore client security rules, so only an authorised project administrator should run this script.

## Data integration
The page reuses the existing Firebase web client bootstrap at `../js/firebase.js` and reads only documents with `region == "Pune"` from:
- `locations`
- `devices`
- `observations`

To connect a real regional site, register its location with at least:
`region: "Pune"`, `zone: "<one of the five zone names>"`, `name`, `status`, and (after approval) precise coordinates and site metadata.

Regional device documents should include:
`region: "Pune"`, `zone`, `locationId`, `deviceId`, `connectionStatus`, `hardware`, and heartbeat metadata.

Regional observation documents should include:
`region: "Pune"`, `zone`, `locationId`, `deviceId`, `timestamp`, `rawValue` (or the existing raw ADC field), `measurementType`, `unit`, `source`, and calibration metadata where applicable.

Do not use raw ADC values as dB(A). Only publish calibrated acoustic measurements when the instrument and measurement method support that claim.

## Security and deployment notes
- Existing Firestore rules allow public reads for the current `locations`, `devices`, and `observations` collections and restrict writes to team members. Confirm that public read access is appropriate before adding sensitive regional fields to these documents.
- The regional page performs read-only queries filtered by `region == "Pune"`. No new public write endpoint or concern-submission form is enabled in this first release.
- Do not put service-account credentials or private keys in browser code.
- The page depends on internet access to load Leaflet, OpenStreetMap tiles, Firebase compat SDK and Google Fonts.
- Verify Firebase query indexes and rules in the actual project before production launch.
- Do not change the existing school-level index page as part of this regional pilot.

## Launch checklist
1. Review the proposed zones and obtain site-owner / authority permissions.
2. Confirm exact installation sites and coordinates.
3. Register regional location records with `region: "Pune"`.
4. Onboard authenticated devices and verify heartbeat + observations.
5. Validate sensor type, calibration and measurement metadata.
6. Test mobile layout, map loading, Firestore reads and security rules.
7. Merge this branch to the Pages deployment branch only after review.
