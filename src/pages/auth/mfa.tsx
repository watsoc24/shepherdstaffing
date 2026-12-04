import type { GetServerSideProps } from "next";
import { useRouter } from "next/router";
import { useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import { AuthCard } from "@/components/AuthCard";
import { Field } from "@/components/Field";
import { Banner } from "@/components/Banner";
import { apiFetch, type ApiError } from "@/lib/client/apiFetch";
import { getAuth } from "@/lib/auth/guards";
import { publicUser } from "@/lib/auth/service";

/**
 * Admin two-factor page: enrollment for admins who have not set MFA up, and
 * the per-session challenge for enrolled admins. This page deliberately does
 * NOT use requirePageAuth (which would redirect here in a loop); it only
 * requires a signed-in, verified admin.
 */
export const getServerSideProps: GetServerSideProps = async (ctx) => {
  const auth = await getAuth(ctx.req, ctx.res);
  if (!auth || !auth.user.emailVerified) {
    return { redirect: { destination: `/login?next=${encodeURIComponent(ctx.resolvedUrl)}`, permanent: false } };
  }
  if (auth.user.role !== "admin") {
    return { redirect: { destination: "/dashboard", permanent: false } };
  }
  if (auth.mfaVerified && auth.user.mfaEnabled) {
    const next = typeof ctx.query.next === "string" && ctx.query.next.startsWith("/") && !ctx.query.next.startsWith("//") ? ctx.query.next : "/admin";
    return { redirect: { destination: next, permanent: false } };
  }
  return {
    props: {
      user: JSON.parse(JSON.stringify(publicUser(auth.user))),
    },
  };
};

const safeNext = (v: unknown) => (typeof v === "string" && v.startsWith("/") && !v.startsWith("//") ? v : "/admin");

export default function Mfa({ user }: { user: { mfaEnabled: boolean } }) {
  const router = useRouter();
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function startSetup() {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ secret: string; otpauthUri: string }>("/api/auth/mfa/enroll", { body: {} });
      setSecret(r.secret);
      setOtpauthUri(r.otpauthUri);
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  }

  // Render the otpauth URI as a scannable QR image, generated in the browser
  // from the same value the page already shows as text. It is never sent
  // anywhere or stored; if generation fails the secret below stays the path.
  useEffect(() => {
    if (!otpauthUri) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(otpauthUri, { width: 240, margin: 2 })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [otpauthUri]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!user.mfaEnabled) {
        const r = await apiFetch<{ backupCodes: string[] }>("/api/auth/mfa/confirm", { body: { code } });
        setBackupCodes(r.backupCodes);
      } else {
        await apiFetch("/api/auth/mfa/verify", { body: { code } });
        await router.push(safeNext(router.query.next));
      }
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  }

  if (backupCodes) {
    return (
      <AuthCard title="Two-factor authentication is on" intro="Save these backup codes somewhere safe. Each one works once if you lose your authenticator app. They will not be shown again.">
        <div className="card" style={{ marginBottom: 16 }}>
          {backupCodes.map((c) => (
            <p key={c} style={{ margin: "4px 0", fontFamily: "monospace", fontSize: "1.1rem" }}>{c}</p>
          ))}
        </div>
        <button className="btn btn-primary btn-block" type="button" onClick={() => router.push(safeNext(router.query.next))}>
          Continue to admin
        </button>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Two-factor authentication"
      intro={
        user.mfaEnabled
          ? "Enter the current code from your authenticator app, or one of your backup codes."
          : "Admin accounts must use two-factor authentication. Set it up now to continue to the admin area."
      }
    >
      {error && <Banner tone="error">{error.message}</Banner>}
      {!user.mfaEnabled && !secret && (
        <button className="btn btn-primary btn-block" type="button" disabled={busy} onClick={startSetup}>
          {busy ? "Preparing…" : "Start setup"}
        </button>
      )}
      {!user.mfaEnabled && secret && (
        <div style={{ marginBottom: 16 }}>
          <p>Add this account to your authenticator app (for example Google Authenticator, 1Password, or Authy):</p>
          <p className="muted">Scan the QR code with your authenticator app, or enter the secret manually.</p>
          {qrDataUrl && (
            <p>
              <img src={qrDataUrl} alt="QR code for setting up two-factor authentication" width={240} height={240} />
            </p>
          )}
          <p style={{ fontFamily: "monospace", wordBreak: "break-all" }}>{secret}</p>
          <p style={{ fontFamily: "monospace", wordBreak: "break-all" }} className="muted">{otpauthUri}</p>
        </div>
      )}
      {(user.mfaEnabled || secret) && (
        <form onSubmit={submit} noValidate>
          <Field
            label={user.mfaEnabled ? "Authentication code" : "Code from your authenticator app"}
            type="text"
            autoComplete="one-time-code"
            inputMode="numeric"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? "Checking…" : user.mfaEnabled ? "Verify" : "Confirm and enable"}
          </button>
        </form>
      )}
    </AuthCard>
  );
}
