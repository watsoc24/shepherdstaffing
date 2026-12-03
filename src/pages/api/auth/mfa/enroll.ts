import { api, clientIp, limit } from "@/lib/api/handler";
import { requireAuth } from "@/lib/auth/guards";
import { startEnrollment } from "@/lib/auth/mfa";

/**
 * POST /api/auth/mfa/enroll: starts admin two-factor enrollment.
 * Uses requireAuth, not the admin gate: a not-yet-enrolled admin must be able
 * to reach this. Returns the secret and otpauth URI once per start; the secret
 * is stored encrypted as pending until /confirm proves possession.
 */
export default api({
  POST: async (req, res) => {
    const ip = clientIp(req);
    const { user } = await requireAuth(req, res);
    await limit("mfa", `user:${user.id}`, `ip:${ip}`);
    const { secret, otpauthUri } = await startEnrollment(user, ip);
    res.status(200).json({ secret, otpauthUri });
  },
});
