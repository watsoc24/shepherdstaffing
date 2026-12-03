import { z } from "zod";
import { api, clientIp, limit, parseBody } from "@/lib/api/handler";
import { requireAuth } from "@/lib/auth/guards";
import { verifyChallenge } from "@/lib/auth/mfa";
import { publicUser } from "@/lib/auth/service";

/**
 * POST /api/auth/mfa/verify: the admin login challenge. Accepts a current
 * TOTP code or a single-use backup code; on success this session's cookie is
 * re-issued as MFA verified. Rate limited under the existing "mfa" limit
 * (10 attempts per 15 minutes, per user and per IP).
 */
export default api({
  POST: async (req, res) => {
    const ip = clientIp(req);
    const { user } = await requireAuth(req, res);
    await limit("mfa", `user:${user.id}`, `ip:${ip}`);
    const { code } = parseBody(req, z.object({ code: z.string().min(6).max(20) }));
    const updated = await verifyChallenge(user, code, ip, res);
    res.status(200).json({ ok: true, user: publicUser(updated) });
  },
});
