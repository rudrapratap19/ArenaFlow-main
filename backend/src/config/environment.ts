export const projects = {
  local: "demo-arenaflow",
  staging: "arenaflow-staging",
  production: "arenaflow-2db49",
} as const;

type Hosted = Exclude<keyof typeof projects, "local">;
type Bindings = Record<string, unknown>;

export function hostedTarget(expected: Hosted, env: Bindings) {
  if (
    (expected !== "staging" && expected !== "production") ||
    env.ARENA_ENV !== expected ||
    env.FIREBASE_PROJECT_ID !== projects[expected] ||
    env.FIRESTORE_DATABASE_ID !== "(default)" ||
    [
      "TEST_SCORING",
      "MODE",
      "LOCAL_NODE_TEST",
      "USE_EMULATORS",
      "FIREBASE_AUTH_EMULATOR_HOST",
      "FIRESTORE_EMULATOR_HOST",
      "FIREBASE_EMULATOR_HUB",
      "IDENTITY",
      "STORE",
    ].some((key) => key in env)
  )
    throw new Error("Invalid hosted environment");
  return { projectId: projects[expected], databaseId: "(default)" } as const;
}

// Check configuration identity only. Google must still authenticate the credential.
export function requireHostedIdentity(
  expected: Hosted,
  env: Bindings,
  serviceAccountPrefix: "arenaflow-api" | "arenaflow-scheduler" = "arenaflow-api",
) {
  const target = hostedTarget(expected, env);
  try {
    const value = env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (typeof value === "string") {
      const data = JSON.parse(value);
      if (
        data?.type === "service_account" &&
        data.project_id === target.projectId &&
        data.client_email ===
          serviceAccountPrefix +
            "@" +
            target.projectId +
            ".iam.gserviceaccount.com" &&
        typeof data.private_key === "string" &&
        data.private_key.trim()
      )
        return target;
    }
  } catch {
    // Parser errors can include secret fragments.
  }
  throw new Error("Invalid backend identity");
}

export function requireSchedulerIdentity(expected: Hosted, env: Bindings) {
  return requireHostedIdentity(expected, env, "arenaflow-scheduler");
}
