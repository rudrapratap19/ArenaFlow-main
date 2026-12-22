import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import { inspectCompetitionReadOnly } from "../src/monitoring/inspector.ts";
import { createEmulatorEnv, localServer } from "../src/local/server.mjs";

// Stage 6G.6 no-billing isolated recovery drill:
// Seeds a 4-sport fictional dataset -> exports a checksummed JSON snapshot ->
// refuses corrupted/wrong-target restores -> wipes emulator -> restores from snapshot ->
// reconciles counts & runs G4 read-only inspector across all 4 sports.
const server = localServer(createEmulatorEnv({ testScoring: false })).listen(
  0,
  "127.0.0.1",
);
await once(server, "listening");
after(async () => {
  server.close();
  await db.terminate();
});

const adminReader = {
  async getDoc(path) {
    const snap = await db.doc(path).get();
    return snap.exists ? snap.data() : undefined;
  },
  async listCollection(path) {
    const snap = await db.collection(path).get();
    return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  },
};

function encodeValue(v) {
  if (v && typeof v.toDate === "function") return { __type: "ts", v: v.toDate().toISOString() };
  if (v instanceof Date) return { __type: "ts", v: v.toISOString() };
  if (Array.isArray(v)) return v.map(encodeValue);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, encodeValue(val)]));
  }
  return v;
}

function decodeValue(v) {
  if (Array.isArray(v)) return v.map(decodeValue);
  if (v && typeof v === "object") {
    if (v.__type === "ts" && typeof v.v === "string") return new Date(v.v);
    return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, decodeValue(val)]));
  }
  return v;
}

async function exportAll(projectId) {
  const docs = [];
  const seen = new Set();
  const walk = async (colRef) => {
    const snap = await colRef.get();
    for (const d of snap.docs) {
      if (!seen.has(d.ref.path)) {
        seen.add(d.ref.path);
        docs.push({ path: d.ref.path, data: encodeValue(d.data()) });
      }
      const subs = await d.ref.listCollections();
      for (const s of subs) await walk(s);
    }
  };
  for (const rootCol of await db.listCollections()) {
    await walk(rootCol);
  }
  // Firestore phantom parent docs (sports/{sport}) are not returned by listCollections()
  // when they have no fields of their own, so explicitly walk each sport sub-root.
  for (const sport of ["football", "cricket", "basketball", "volleyball"]) {
    for (const s of await db.doc("sports/" + sport).listCollections()) {
      await walk(s);
    }
  }
  docs.sort((a, b) => a.path.localeCompare(b.path));
  const payload = JSON.stringify(docs);
  const sha256 = createHash("sha256").update(payload).digest("hex");
  return { projectId, exportedAt: new Date().toISOString(), count: docs.length, sha256, docs };
}

async function wipeAll() {
  const res = await fetch(
    "http://127.0.0.1:8080/emulator/v1/projects/demo-arenaflow/databases/(default)/documents",
    { method: "DELETE" },
  );
  assert.equal(res.status, 200, "wipe emulator failed");
}

async function restoreSnapshot(snapshot, targetProject) {
  if (snapshot.projectId !== targetProject) {
    throw new Error("wrong_target_project");
  }
  if (!Array.isArray(snapshot.docs) || snapshot.docs.length !== snapshot.count) {
    throw new Error("count_mismatch");
  }
  const actualHash = createHash("sha256")
    .update(JSON.stringify(snapshot.docs))
    .digest("hex");
  if (actualHash !== snapshot.sha256) {
    throw new Error("checksum_mismatch");
  }
  const requiredRoots = ["users/", "publicEvents/", "sports/"];
  for (const req of requiredRoots) {
    if (!snapshot.docs.some((d) => d.path.startsWith(req))) {
      throw new Error("missing_required_collection:" + req);
    }
  }
  for (let i = 0; i < snapshot.docs.length; i += 400) {
    const batch = db.batch();
    for (const item of snapshot.docs.slice(i, i + 400)) {
      batch.set(db.doc(item.path), decodeValue(item.data));
    }
    await batch.commit();
  }
}

async function createOrg(sports) {
  const email = crypto.randomUUID() + "@example.org";
  const password = crypto.randomUUID();
  const { uid } = await auth.createUser({ email, password, emailVerified: true });
  await db.doc("users/" + uid).set({
    displayName: "Drill Org",
    role: "organizer",
    approvedSports: sports,
    accountStatus: "active",
    schemaVersion: 2,
  });
  const r = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  return { uid, token: (await r.json()).idToken };
}

async function api(path, body, actor) {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/sports/${path}`, {
    method: "POST",
    headers: {
      authorization: "Bearer " + actor.token,
      "idempotency-key": crypto.randomUUID(),
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  assert.equal(r.status, 200, `${path}: ${JSON.stringify(data)}`);
  return data;
}

test("6G.6: isolated emulator export/verify/wipe/restore drill passes G4 inspector across all 4 sports", async () => {
  const t0 = Date.now();
  await wipeAll();
  const org = await createOrg(["football", "cricket", "basketball", "volleyball"]);
  const startMs = Date.now() + 86400000;
  const deadlineMs = Date.now() + 3600000;
  const cups = [
    { sport: "football", config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" } },
    { sport: "cricket", config: { side: 6, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" } },
    { sport: "basketball", config: { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 } },
    { sport: "volleyball", config: { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 } },
  ];
  const ids = [];
  for (const c of cups) {
    const created = await api(
      `${c.sport}/tournaments`,
      {
        name: `Drill ${c.sport}`,
        venue: "Arena",
        capacity: 4,
        timeZone: "Asia/Kolkata",
        config: c.config,
        registrationDeadline: deadlineMs,
        startsAt: startMs,
      },
      org,
    );
    await api(`${c.sport}/tournaments/${created.id}/publish`, { revision: 1 }, org);
    await api(`${c.sport}/tournaments/${created.id}/open`, { revision: 2 }, org);
    await api(`${c.sport}/tournaments/${created.id}/close`, { revision: 3 }, org);
    ids.push({ sport: c.sport, id: created.id });
  }
  await db.doc("systemJobs/registrationExpiry").set({
    generation: 1,
    cursorDeadline: null,
    cursorDocument: null,
    updatedAt: new Date(),
  });

  // 1. Export consistent snapshot with SHA-256 checksum.
  const snap = await exportAll("demo-arenaflow");
  assert.ok(snap.count > 12, `expected seeded docs, got ${snap.count}`);

  // 2. Reject wrong target project, corrupted checksum, and missing collections.
  await assert.rejects(() => restoreSnapshot(snap, "arenaflow-2db49"), /wrong_target_project/);
  await assert.rejects(
    () => restoreSnapshot({ ...snap, sha256: "0".repeat(64) }, "demo-arenaflow"),
    /checksum_mismatch/,
  );
  const emptyDocs = [];
  await assert.rejects(
    () =>
      restoreSnapshot(
        {
          ...snap,
          count: 0,
          docs: emptyDocs,
          sha256: createHash("sha256").update(JSON.stringify(emptyDocs)).digest("hex"),
        },
        "demo-arenaflow",
      ),
    /missing_required_collection/,
  );

  // 3. Wipe and restore into clean isolated emulator.
  await wipeAll();
  const afterWipe = await exportAll("demo-arenaflow");
  assert.equal(afterWipe.count, 0);

  await restoreSnapshot(snap, "demo-arenaflow");
  const afterRestore = await exportAll("demo-arenaflow");
  assert.equal(afterRestore.count, snap.count);
  assert.equal(afterRestore.sha256, snap.sha256);

  // 4. Verify G4 read-only inspector passes cleanly for all 4 sports.
  for (const item of ids) {
    const res = await inspectCompetitionReadOnly(adminReader, item.sport, item.id);
    assert.equal(res.status, "clean", `${item.sport}: ${JSON.stringify(res)}`);
  }
  const elapsedMs = Date.now() - t0;
  console.log(`RECOVERY_DRILL: docs=${snap.count} sha256=${snap.sha256.slice(0, 12)} elapsedMs=${elapsedMs} status=clean`);
});
