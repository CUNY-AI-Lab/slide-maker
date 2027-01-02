import {
  CAIL_CANONICAL_ISSUER,
  loadIdentityVerifierConfig,
  readIdentityKeyring,
  verifyIdentityJwt,
  verifyKeyringGatewayJwt,
  type IdentityVerifierConfig,
} from "@cuny-ai-lab/cail-identity";
import type { CailCredential } from "@cuny-ai-lab/cail-client";
import type { Env } from "./env";
import { AppError } from "./errors";

export const APP_AUDIENCE = "cail:slides";
export const GATEWAY_AUDIENCE = "cail:gateway";

export interface Caller {
  /** Verified opaque CAIL subject (same on both legs). */
  subject: string;
  /** The Gateway leg, forwarded to the Gateway as the person's credential. */
  gatewayCredential: CailCredential;
}

type Configs = [IdentityVerifierConfig, IdentityVerifierConfig];
// One verifier snapshot per distinct configuration per isolate. Loading imports keys; keep it off
// the hot path. A failed load is never cached, so a fixed secret takes effect on the next request.
let cached: { key: string; configs: Promise<Configs> } | null = null;

function unavailable(): AppError {
  return new AppError("identity_unavailable", "Sign-in verification is temporarily unavailable.", 503, true);
}

export async function verifierConfigs(env: Env): Promise<Configs> {
  const key = JSON.stringify([env.CAIL_IDENTITY_JWKS ?? null, env.CAIL_IDENTITY_JWKS_NEXT ?? null, env.CAIL_IDENTITY_ISSUER ?? null]);
  if (cached?.key === key) return cached.configs;
  const configs = (async (): Promise<Configs> => {
    const results = await Promise.all(
      [APP_AUDIENCE, GATEWAY_AUDIENCE].map((expectedAudience) =>
        loadIdentityVerifierConfig({
          jwks: env.CAIL_IDENTITY_JWKS,
          jwksNext: env.CAIL_IDENTITY_JWKS_NEXT || undefined,
          issuer: env.CAIL_IDENTITY_ISSUER,
          expectedAudience,
          supportedIssuers: [CAIL_CANONICAL_ISSUER],
        }),
      ),
    );
    const [app, gateway] = results;
    if (!app?.ok || !gateway?.ok) throw unavailable();
    return [app.config, gateway.config];
  })();
  cached = { key, configs };
  configs.catch(() => {
    if (cached?.configs === configs) cached = null;
  });
  return configs;
}

const invalid = () => new AppError("invalid_credential", "Your sign-in has expired or is invalid. Sign in again.", 401);

/** Verifies both identity legs Doorway sends. Throws AppError 401/503 per the CAIL contract. */
export async function authenticate(request: Request, env: Env): Promise<Caller> {
  const [appConfig, gatewayConfig] = await verifierConfigs(env);
  // Only an absent app leg means "no session". A present but malformed leg is an invalid credential.
  if (request.headers.get("x-cail-identity-jwt") === null) throw new AppError("authentication_required", "Sign in with CUNY to continue.", 401);
  const keyring = readIdentityKeyring(request.headers);
  if (!keyring) throw invalid();
  const identity = await verifyIdentityJwt(keyring.appJwt, appConfig);
  if (!identity) throw invalid();
  const gateway = await verifyKeyringGatewayJwt(keyring, gatewayConfig, identity.subject);
  if (!gateway || !keyring.gatewayJwt) throw invalid();
  return { subject: identity.subject, gatewayCredential: { kind: "jwt", token: keyring.gatewayJwt } };
}
