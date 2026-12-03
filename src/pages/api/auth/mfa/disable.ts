import { z } from "zod";
import { api, clientIp, limit, parseBody } from "@/lib/api/handler";
import { requireAuth } from "@/lib/auth/guards";
import { disableMfa } from "@/lib/auth/mfa";
import { publicUser } from "@/lib/auth/service";
import { forbidden } from "@/lib/api/errors";

/**
 * POST /api/auth/mfa/disable: turns off the admin's own MFA. Requires an
 * already MFA verified session plus a fresh code. The account is then gated
 * back to enrollment before any further admin access.
 */
export default api({
  POST: async (req, res) => {
    const ip = clientIp(req);
    const ctx = await requireAuth(req, res);
    await limit("mfa", `user:${ctx.user.id}`, `ip:${ip}`);
    if (!ctx.mfaVerified) throw forbidden("Verify two-factor authentication first.", "MFA_VERIFICATION_REQUIRED");
    const { code } = parseBody(req, z.object({ code: z.string().min(6).max(20) }));
    const updated = await disableMfa(ctx.user, code, ip, res);
    res.status(200).json({ ok: true, user: publicUser(updated) });
  },
});
