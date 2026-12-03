import { api } from "@/lib/api/handler";
import { getAuth } from "@/lib/auth/guards";
import { publicUser } from "@/lib/auth/service";
import { mfaRequirement } from "@/lib/auth/mfa";

export default api({
  GET: async (req, res) => {
    const ctx = await getAuth(req, res);
    if (!ctx) return res.status(200).json({ user: null, entitlements: null });
    const need = mfaRequirement(ctx.user, ctx.mfaVerified);
    res.json({
      user: { ...publicUser(ctx.user), mfaVerified: ctx.mfaVerified, mfaRequired: need !== null },
      entitlements: ctx.entitlements,
    });
  },
});
