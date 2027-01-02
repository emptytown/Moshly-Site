// Deployed by hand (Supabase project "moshly"), with verify_jwt off: the token is checked here.
// Entry point: the database and the hub's public key. The work is in store.js.
import { createRemoteJWKSet, jwtVerify } from "npm:jose@6.2.2";
import postgres from "npm:postgres@3.4.7";
import { createStore } from "./store.js";

const hubKeys = createRemoteJWKSet(new URL("https://moshly.io/api/auth/jwks"));
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2, idle_timeout: 20 });

/** The user in a one-minute token signed by the hub for this function, or null. */
async function verify(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, hubKeys, {
      algorithms: ["RS256"],
      issuer: "https://moshly.io",
      audience: "moshly-days-store",
    });
    return payload.sub || null;
  } catch (err) {
    console.warn("token refused", (err as Error).message);
    return null;
  }
}

Deno.serve(createStore({ sql, verify }));
