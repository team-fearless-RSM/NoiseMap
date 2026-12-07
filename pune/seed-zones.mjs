/**
 * Seed the five proposed NoiseMap Pune zones into Firestore.
 * Creates planned location records only; no devices, observations or exact coordinates.
 * Run on a trusted machine with a Firebase service-account JSON file.
 */
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import fs from "node:fs/promises";

const projectId = process.env.FIREBASE_PROJECT_ID || "noisemap-a8609";
const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credentialPath) throw new Error("Set GOOGLE_APPLICATION_CREDENTIALS to your service-account JSON file path.");
const account = JSON.parse(await fs.readFile(credentialPath, "utf8"));
initializeApp({ credential: cert(account), projectId });
const db = getFirestore();

const zones = [
  ["PUNE-SHIVAJINAGAR","Shivajinagar","Central-city and educational surroundings"],
  ["PUNE-SWARGATE","Swargate","Transport interchange"],
  ["PUNE-HADAPSAR","Hadapsar","Commercial and residential mix"],
  ["PUNE-KOTHRUD","Kothrud","Residential and commercial mix"],
  ["PUNE-YERAWADA","Yerawada","Institutional and transport corridor"]
];

for (const [id, zone, context] of zones) {
  const ref = db.collection("locations").doc(id);
  const existing = await ref.get();
  await ref.set({
    region: "Pune", city: "Pune", zone,
    name: "NoiseMap Pune - " + zone,
    siteName: "Proposed " + zone + " pilot area",
    context,
    siteDescription: "Proposed regional pilot zone. Exact site, permissions and installation coordinates are pending.",
    status: "planned", deploymentStatus: "planned", siteApprovalStatus: "pending",
    coordinates: null, coordinatesApproved: false, deviceInstalled: false,
    updatedAt: FieldValue.serverTimestamp(),
    ...(existing.exists ? {} : { createdAt: FieldValue.serverTimestamp() })
  }, { merge: true });
  console.log("Seeded " + id + " (planned)");
}
console.log("Done. Five planned location records are ready. No devices or observations were created.");
