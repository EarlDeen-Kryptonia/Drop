import { Hono } from "hono";
import type { AppEnv, Bindings } from "./env";
import { connectDb } from "./db";
import { authRoutes } from "./routes/auth";
import { accountRoutes } from "./routes/account";
import { passwordResetRoutes } from "./routes/password-reset";
import { legacyRoutes } from "./routes/legacy";
import { bankRoutes } from "./routes/banks";
import { tripShareRoutes } from "./routes/trip-share";
import { payMyRideRoutes, payPage } from "./routes/paymyride";
import { walletTransferRoutes } from "./routes/wallet-transfer";
import { adminTransferRoutes } from "./routes/admin-transfers";
import { adminPayMyRideRoutes } from "./routes/admin-paymyride";
import { adminUserRoutes } from "./routes/admin-users";
import { adminRideRoutes } from "./routes/admin-rides";
import { adminCourierRoutes } from "./routes/admin-courier";
import { adminScheduledRoutes } from "./routes/admin-scheduled";
import { adminDocumentRoutes } from "./routes/admin-documents";
import { payoutRoutes, adminPayoutRoutes } from "./routes/payouts";
import { adminBankRoutes } from "./routes/admin-banks";
import { userRoutes } from "./routes/users";
import { adminRoutes } from "./routes/admin";
import { adminCatalogRoutes } from "./routes/admin-catalog";
import { adminPlacesRoutes } from "./routes/admin-places";
import { adminAirportRoutes, airportPublicRoutes } from "./routes/admin-airports";
import { walletRoutes } from "./routes/wallet";
import { adminWalletRoutes } from "./routes/admin-wallets";
import { mapRoutes } from "./routes/maps";
import { modeRoutes } from "./routes/mode";
import { driverOnlineRoutes } from "./routes/driver-online";
import { driverExtraRoutes } from "./routes/driver-extras";
import { placeRoutes } from "./routes/places";
import { regionRoutes } from "./routes/region";
import { pushRoutes } from "./routes/push";
import { adminPushTemplateRoutes } from "./routes/admin-push-templates";
import { adminEmailTemplateRoutes } from "./routes/admin-email-templates";
import { adminOpsRoutes } from "./routes/admin-ops";
import { retryPushes } from "./lib/push-delivery";
import { retryEmails } from "./lib/email-delivery";
import { brandRoutes, adminBrandRoutes } from "./routes/brand";
import { mapIconRoutes, adminMapIconRoutes, serviceIconRoutes, adminServiceIconRoutes } from "./routes/map-icons";
import { safetyRoutes, adminSafetyRoutes } from "./routes/safety";
import { adminSafetyCenterRoutes } from "./routes/admin-safety-center";
import { adminAnalyticsRoutes } from "./routes/admin-analytics";
import { adminFinanceRoutes } from "./routes/admin-finance";
import { adminAuditLogRoutes } from "./routes/admin-audit-logs";
import { rideRoutes } from "./routes/rides";
import { driverRideRoutes } from "./routes/driver-rides";
import { rideExtraRoutes } from "./routes/ride-extras";
import { rideChatRoutes } from "./routes/ride-chat";
import { rideCallRoutes } from "./routes/ride-calls";
import { rideBidRoutes } from "./routes/ride-bids";
import { sweepBids } from "./lib/bidding";
import { sweepCalls } from "./lib/calls";
import { purgeOldChat } from "./lib/chat";
import { sweepScheduled } from "./lib/scheduled";
import { sweepRides } from "./lib/ride-sweep";
import { driverApplicationRoutes } from "./routes/driver-application";
import { adminDriverApplicationRoutes } from "./routes/admin-driver-applications";
import { sessionRoutes } from "./routes/session";
import { profilePhotoRoutes } from "./routes/profile-photo";
import { setPublicOrigin } from "./serializers/user";

const app = new Hono<AppEnv>();
app.use("*", async (c, next) => { setPublicOrigin(new URL(c.req.url).origin); await next(); });

// Liveness check. Used by uptime monitors and the /admin page.
// (Workers freeze the clock outside a request, so time is read per request.)
app.get("/api/health", (c) =>
  c.json({
    ok: true,
    service: "drop-api",
    version: "0.1.0",
    time: new Date().toISOString(),
  }),
);

// Deep check: opens a real database connection through Hyperdrive.
app.get("/api/health/db", async (c) => {
  try {
    const db = await connectDb(c.env.HYPERDRIVE.connectionString);
    try {
      const r = await db.query("select 1 as ok, (select count(*)::int from app.regions) as regions");
      return c.json({ ok: r.rows[0].ok === 1, regions: r.rows[0].regions });
    } finally {
      c.executionCtx.waitUntil(db.end().catch(() => undefined));
    }
  } catch (err) {
    console.error("db health failed", err);
    return c.json({ ok: false, message: "Database unreachable" }, 503);
  }
});

app.route("/api", authRoutes);
app.route("/api", accountRoutes);
app.route("/api", passwordResetRoutes);
app.route("/api", userRoutes);
app.route("/api", adminRoutes);
app.route("/api", adminCatalogRoutes);
app.route("/api", adminPlacesRoutes);
app.route("/api", adminAirportRoutes);
app.route("/api", airportPublicRoutes);
app.route("/api", walletRoutes);
app.route("/api", adminWalletRoutes);
app.route("/api", mapRoutes);
app.route("/api", modeRoutes);
app.route("/api", driverOnlineRoutes);
app.route("/api", driverExtraRoutes);
app.route("/api", placeRoutes);
app.route("/api", regionRoutes);
app.route("/api", pushRoutes);
app.route("/api", adminPushTemplateRoutes);
app.route("/api", adminEmailTemplateRoutes);
app.route("/api", adminOpsRoutes);
app.route("/api", brandRoutes);
app.route("/api", adminBrandRoutes);
app.route("/api", mapIconRoutes);
app.route("/api", adminMapIconRoutes);
app.route("/api", serviceIconRoutes);
app.route("/api", adminServiceIconRoutes);
app.route("/api", safetyRoutes);
app.route("/api", adminSafetyRoutes);
app.route("/api", adminSafetyCenterRoutes);
app.route("/api", adminAnalyticsRoutes);
app.route("/api", adminFinanceRoutes);
app.route("/api", adminAuditLogRoutes);
app.route("/api", rideRoutes);
app.route("/api", driverRideRoutes);
app.route("/api", rideExtraRoutes);
app.route("/api", rideChatRoutes);
app.route("/api", rideCallRoutes);
app.route("/api", rideBidRoutes);
app.route("/api", driverApplicationRoutes);
app.route("/api", adminDriverApplicationRoutes);
app.route("/api", legacyRoutes);
app.route("/api", bankRoutes);
app.route("/api", tripShareRoutes);
app.route("/api", payMyRideRoutes);
app.route("/", payPage);
app.route("/", tripShareRoutes);
app.route("/api", walletTransferRoutes);
app.route("/api", adminTransferRoutes);
app.route("/api", adminPayMyRideRoutes);
app.route("/api", adminUserRoutes);
app.route("/api", adminRideRoutes);
app.route("/api", adminCourierRoutes);
app.route("/api", adminScheduledRoutes);
app.route("/api", adminDocumentRoutes);
app.route("/api", payoutRoutes);
app.route("/api", adminPayoutRoutes);
app.route("/api", adminBankRoutes);
app.route("/api", sessionRoutes);
app.route("/api", profilePhotoRoutes);

// Any other /api route that does not exist yet returns JSON, never HTML.
app.all("/api/*", (c) =>
  c.json({ message: "Not found", status: 404 }, 404),
);

// Visiting the bare domain sends people to the admin dashboard.

// Everything else (unknown paths) is a plain 404.
app.notFound((c) => c.text("Not found", 404));

app.onError((err, c) => {
  console.error("Unhandled error", err);
  return c.json({ message: "Internal server error", status: 500 }, 500);
});

export default {
  fetch: app.fetch,
  /** Every minute: expire unaccepted ride requests and take silent drivers offline. */
  async scheduled(_event: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        const db = await connectDb(env.HYPERDRIVE.connectionString);
        try {
          console.log("ride sweep", JSON.stringify(await sweepRides(db)), "scheduled", JSON.stringify(await sweepScheduled(db, env)), "chat purged", await purgeOldChat(db, env), "calls closed", await sweepCalls(db, env), "bids closed", JSON.stringify(await sweepBids(db, env)), "pushes retried", await retryPushes(db, env), "emails retried", await retryEmails(db, env));
        } finally {
          await db.end();
        }
      })(),
    );
  },
} satisfies ExportedHandler<Bindings>;
