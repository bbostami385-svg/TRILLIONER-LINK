import { getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

let firebaseApp: App | null = null;
const firebaseProjectId = process.env.VITE_FIREBASE_PROJECT_ID ?? "";
export const firebaseServerConfigured = Boolean(firebaseProjectId);

function getFirebaseApp() {
  if (!firebaseServerConfigured) {
    throw new Error("Firebase server auth is not configured. Set VITE_FIREBASE_PROJECT_ID on the server.");
  }
  if (firebaseApp) return firebaseApp;
  // ID-token verification uses Google's public signing certificates and the
  // Firebase project ID; no privileged service-account key is needed.
  firebaseApp = getApps()[0] ?? initializeApp({ projectId: firebaseProjectId });
  return firebaseApp;
}

/** Verify a Firebase ID token on the server before issuing an app session. */
export async function verifyFirebaseIdToken(idToken: string) {
  if (!idToken.trim()) throw new Error("A Firebase ID token is required.");
  return getAuth(getFirebaseApp()).verifyIdToken(idToken, true);
}
