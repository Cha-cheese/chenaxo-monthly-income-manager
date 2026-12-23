import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "npm:@simplewebauthn/server@13.3.3";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Local development only. Production origin/RP ID will be configured separately.
const RP_NAME = "Chenaxo";
const RP_ID = Deno.env.get("WEBAUTHN_RP_ID");
const WEBAUTHN_ORIGIN = Deno.env.get("WEBAUTHN_ORIGIN");

if (!RP_ID || !WEBAUTHN_ORIGIN) {
  throw new Error("Missing required WebAuthn environment configuration");
}

const ALLOWED_ORIGINS = new Set([WEBAUTHN_ORIGIN]);

const corsHeaders = {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Vary": "Origin",
};

function json(data: unknown, status = 200, origin = "") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
      "Content-Type": "application/json",
    },
  });
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function safeLabel(value: unknown): string {
  if (typeof value !== "string") return "This device";
  return value.trim().replace(/[<>]/g, "").slice(0, 60) || "This device";
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";

  if (req.method === "OPTIONS") {
    if (!ALLOWED_ORIGINS.has(origin)) {
      return new Response(null, { status: 403 });
    }
    return new Response("ok", {
      headers: {
        ...corsHeaders,
        "Access-Control-Allow-Origin": origin,
      },
    });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405, origin);
  }

  if (!ALLOWED_ORIGINS.has(origin)) {
    return json({ error: "Origin not allowed" }, 403);
  }

  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token || token === authorization) {
      return json({ error: "Authentication required" }, 401, origin);
    }

    const authClient = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } =
      await authClient.auth.getUser(token);

    if (authError || !authData.user) {
      return json({ error: "Invalid or expired session" }, 401, origin);
    }

    const user = authData.user;

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json();
    const action = body?.action;
    const expectedOrigin = origin;

    async function saveChallenge(challenge: string, ceremony: string) {
      await admin
        .from("webauthn_challenges")
        .delete()
        .lt("expires_at", new Date().toISOString());

      const { error } = await admin
        .from("webauthn_challenges")
        .insert({
          challenge,
          user_id: user.id,
          ceremony,
          expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        });

      if (error) throw error;
    }

    async function consumeChallenge(challenge: string, ceremony: string) {
      const { data, error } = await admin.rpc("consume_webauthn_challenge", {
        p_challenge: challenge,
        p_user_id: user.id,
        p_ceremony: ceremony,
      });

      if (error) throw error;
      if (data !== true) throw new Error("Challenge expired or already used");
    }

    function getResponseChallenge(response: any, expectedType: string): string {
      const encoded = response?.response?.clientDataJSON;
      if (typeof encoded !== "string" || !encoded) {
        throw new Error("Missing WebAuthn clientDataJSON");
      }

      const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
      const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
      const clientData = JSON.parse(new TextDecoder().decode(bytes));

      if (clientData.type !== expectedType || typeof clientData.challenge !== "string") {
        throw new Error("Invalid WebAuthn client data");
      }

      return clientData.challenge;
    }

    async function findExactChallenge(response: any, ceremony: string) {
      const expectedType = ceremony === "registration"
        ? "webauthn.create"
        : "webauthn.get";

      const challenge = getResponseChallenge(response, expectedType);

      const { data, error } = await admin
        .from("webauthn_challenges")
        .select("challenge")
        .eq("challenge", challenge)
        .eq("user_id", user.id)
        .eq("ceremony", ceremony)
        .is("consumed_at", null)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error("Challenge expired, invalid, or already used");

      return data.challenge;
    }

    if (action === "registration-options") {
      const { data: existing, error } = await admin
        .from("webauthn_credentials")
        .select("credential_id, transports")
        .eq("user_id", user.id);

      if (error) throw error;

      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: RP_ID,
        userID: new TextEncoder().encode(user.id),
        userName: user.email || user.id,
        userDisplayName: user.email || "Chenaxo user",
        attestationType: "none",
        excludeCredentials: (existing || []).map((item) => ({
          id: item.credential_id,
          transports: item.transports,
        })),
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          residentKey: "required",
          userVerification: "required",
        },
      });

      await saveChallenge(options.challenge, "registration");
      return json({ options }, 200, origin);
    }

    if (action === "registration-verify") {
      const response = body.response;
      if (!response) return json({ error: "Missing response" }, 400, origin);

      const exactChallenge = await findExactChallenge(response, "registration");
      await consumeChallenge(exactChallenge, "registration");

      const verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: exactChallenge,
        expectedOrigin,
        expectedRPID: RP_ID,
        requireUserVerification: true,
      });

      if (!verification.verified || !verification.registrationInfo) {
        return json({ verified: false }, 400, origin);
      }

      const info = verification.registrationInfo;
      const credential = info.credential;

      const { error: insertError } = await admin
        .from("webauthn_credentials")
        .insert({
          credential_id: credential.id,
          user_id: user.id,
          public_key: toBase64(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports || [],
          device_type: info.credentialDeviceType,
          backed_up: info.credentialBackedUp,
          label: safeLabel(body.label),
        });

      if (insertError) throw insertError;

      return json({ verified: true }, 200, origin);
    }

    if (action === "authentication-options") {
      const { data: credentials, error } = await admin
        .from("webauthn_credentials")
        .select("credential_id, transports")
        .eq("user_id", user.id);

      if (error) throw error;
      if (!credentials?.length) {
        return json({ error: "No passkey registered" }, 404, origin);
      }

      const options = await generateAuthenticationOptions({
        rpID: RP_ID,
        allowCredentials: credentials.map((item) => ({
          id: item.credential_id,
          transports: item.transports,
        })),
        userVerification: "required",
      });

      await saveChallenge(options.challenge, "authentication");
      return json({ options }, 200, origin);
    }

    if (action === "authentication-verify") {
      const response = body.response;
      if (!response?.id) {
        return json({ error: "Missing credential response" }, 400, origin);
      }

      const exactChallenge = await findExactChallenge(response, "authentication");
      await consumeChallenge(exactChallenge, "authentication");

      const { data: stored, error: credentialError } = await admin
        .from("webauthn_credentials")
        .select("*")
        .eq("user_id", user.id)
        .eq("credential_id", response.id)
        .maybeSingle();

      if (credentialError) throw credentialError;
      if (!stored) throw new Error("Credential not registered to this account");

      const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: exactChallenge,
        expectedOrigin,
        expectedRPID: RP_ID,
        credential: {
          id: stored.credential_id,
          publicKey: fromBase64(stored.public_key),
          counter: Number(stored.counter),
          transports: stored.transports,
        },
        requireUserVerification: true,
      });

      if (!verification.verified) {
        return json({ verified: false }, 401, origin);
      }

      const { error: updateError } = await admin
        .from("webauthn_credentials")
        .update({
          counter: verification.authenticationInfo.newCounter,
          last_used_at: new Date().toISOString(),
        })
        .eq("user_id", user.id)
        .eq("credential_id", response.id);

      if (updateError) throw updateError;

      return json({ verified: true }, 200, origin);
    }

    if (action === "credentials-list") {
      const { data, error } = await admin
        .from("webauthn_credentials")
        .select("credential_id, label, device_type, backed_up, created_at, last_used_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true });

      if (error) throw error;
      return json({ credentials: data || [] }, 200, origin);
    }

    if (action === "credential-delete") {
      const credentialId = body.credentialId;
      if (typeof credentialId !== "string" || !credentialId) {
        return json({ error: "Credential ID required" }, 400, origin);
      }

      const { error } = await admin
        .from("webauthn_credentials")
        .delete()
        .eq("user_id", user.id)
        .eq("credential_id", credentialId);

      if (error) throw error;
      return json({ deleted: true }, 200, origin);
    }

    return json({ error: "Unknown action" }, 400, origin);
  } catch (error) {
    console.error("WebAuthn request failed:", error);
    return json({ error: "Unable to complete WebAuthn request" }, 400, origin);
  }
});
