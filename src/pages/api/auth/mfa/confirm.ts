import { z } from "zod";
import { api, clientIp, limit, parseBody } from "@/lib/api/handler";
import { requireAuth } from "@/lib/auth/guards";
import { confirmEnrollment } from "@/lib/auth/mfa";
import { publicUser } from "@/lib/auth/service";

/**
 * POST /api/auth/mfa/confirm: proves possession of the pending secret with a
 * code, enables MFA, and returns the single-use backup codes exactly once.
 */
export default api({
  POST: async (req, res) => {
    const ip = clientIp(req);
    const { user } = await requireAuth(req, res);
    await limit("mfa", `user:${user.id}`, `ip:${ip}`);
    const { code } = parseBody(req, z.object({ code: z.string().min(6).max(20) }));
    const { backupCodes } = await confirmEnrollment(user, code, ip, res);
    const fresh = { ...user, mfaEnabled: true };
    res.status(200).json({ ok: true, backupCodes, user: publicUser(fresh) });
  },
});
