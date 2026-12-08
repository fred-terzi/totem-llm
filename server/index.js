process.env.NODE_ENV === "development"
  ? require("dotenv").config({ path: `.env.${process.env.NODE_ENV}` })
  : require("dotenv").config();

const os = require("os");
const path = require("path");
const { mkdirSync } = require("fs");
if (!process.env.STORAGE_DIR) {
  process.env.STORAGE_DIR = path.join(os.homedir(), "totem-llm");
}
// Ensure all required storage subdirectories exist
for (const sub of [
  "documents",
  "vector-cache",
  "models",
  "direct-uploads",
  "generated-files",
  "comkey",
  "tmp",
  "assets",
  "chatgpt-import",
]) {
  mkdirSync(path.join(process.env.STORAGE_DIR, sub), { recursive: true });
}

require("./utils/logger")();
const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const { reqBody } = require("./utils/http");
const { systemEndpoints } = require("./endpoints/system");
const { workspaceEndpoints } = require("./endpoints/workspaces");
const { chatEndpoints } = require("./endpoints/chat");
const { embeddedEndpoints } = require("./endpoints/embed");
const { embedManagementEndpoints } = require("./endpoints/embedManagement");
const { getVectorDbClass } = require("./utils/helpers");
const { adminEndpoints } = require("./endpoints/admin");
const { modelRouterEndpoints } = require("./endpoints/modelRouter");
const { inviteEndpoints } = require("./endpoints/invite");
const { walletEndpoints } = require("./endpoints/wallet");
const { utilEndpoints } = require("./endpoints/utils");
const { developerEndpoints } = require("./endpoints/api");
const { extensionEndpoints } = require("./endpoints/extensions");
const { bootHTTP, bootSSL } = require("./utils/boot");
const { workspaceThreadEndpoints } = require("./endpoints/workspaceThreads");
const { documentEndpoints } = require("./endpoints/document");
const { filesystemEndpoints } = require("./endpoints/filesystem");
const { agentWebsocket } = require("./endpoints/agentWebsocket");
const {
  agentSkillWhitelistEndpoints,
} = require("./endpoints/agentSkillWhitelist");
const { agentFileServerEndpoints } = require("./endpoints/agentFileServer");
const { experimentalEndpoints } = require("./endpoints/experimental");
const { browserExtensionEndpoints } = require("./endpoints/browserExtension");
const { communityHubEndpoints } = require("./endpoints/communityHub");
const { agentFlowEndpoints } = require("./endpoints/agentFlows");
const { mcpServersEndpoints } = require("./endpoints/mcpServers");
const { mobileEndpoints } = require("./endpoints/mobile");
const { webPushEndpoints } = require("./endpoints/webPush");
const { telegramEndpoints } = require("./endpoints/telegram");
const { scheduledJobEndpoints } = require("./endpoints/scheduledJobs");
const {
  outlookAgentEndpoints,
} = require("./endpoints/utils/outlookAgentUtils");
const {
  googleAgentSkillEndpoints,
} = require("./endpoints/utils/googleAgentSkillEndpoints");
const { memoryEndpoints } = require("./endpoints/memory");
const { featureEndpoints } = require("./endpoints/features");
const { importChatgptEndpoints } = require("./endpoints/importChatgpt");
const { creditEndpoints } = require("./endpoints/credits");
const { paymentEndpoints, paymentSweeper } = require("./endpoints/payments");
const { httpLogger } = require("./middleware/httpLogger");
const app = express();
const apiRouter = express.Router();
// Body limit is bounded by default to protect against OOM under concurrent
// large payloads. Document uploads go through multer (multipart) and are not
// affected by this — this only bounds the JSON/text/urlencoded parsers.
// Override with BODY_LIMIT (e.g. BODY_LIMIT="3GB") if huge payloads through
// those parsers are genuinely required.
const FILE_LIMIT = process.env.BODY_LIMIT || "50MB";

// Only log HTTP requests in development mode and if the ENABLE_HTTP_LOGGER environment variable is set to true
if (
  process.env.NODE_ENV === "development" &&
  !!process.env.ENABLE_HTTP_LOGGER
) {
  app.use(
    httpLogger({
      enableTimestamps: !!process.env.ENABLE_HTTP_LOGGER_TIMESTAMPS,
    })
  );
}
// CORS allowlist. Previously `origin: true` reflected any Origin header back
// (effective wildcard-with-credentials), which allowed any website on the
// internet to make credentialed cross-origin requests against the API.
// Allowed origins are now configured via CORS_ORIGIN (comma-separated), e.g.:
//   CORS_ORIGIN="https://beta.totem.xyz"
// Requests without an Origin header (curl, server-to-server, same-origin
// fetches) are unaffected — only browsers send Origin.
// NOTE: /api/embed/* routes are intentionally public cross-origin widgets and
// enforce their own per-config domain allowlists (see canRespond middleware),
// so they keep the old reflect-any-origin behavior.
const normalizeOrigin = (o) => (o || "").trim().replace(/\/+$/, "");
const CORS_ORIGINS = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((s) => normalizeOrigin(s))
  .filter(Boolean);
// In development the API is only ever exposed on the local machine / LAN, so
// we skip the CORS_ORIGIN allowlist and allow any origin. This lets you
// connect over the LAN (a different host/port) without listing each origin.
// Production is unaffected and still enforces the allowlist above.
const IS_DEV = process.env.NODE_ENV === "development";

app.use(function corsHandler(req, res, next) {
  const isEmbedRoute = req.path.startsWith("/api/embed/");
  cors({
    origin: isEmbedRoute || IS_DEV
      ? true
      : (origin, callback) => {
          // Allow same-origin / non-browser clients (no Origin header).
          if (!origin) return callback(null, true);
          if (CORS_ORIGINS.includes(normalizeOrigin(origin))) return callback(null, true);
          return callback(
            new Error(`CORS: origin ${origin} not allowed`),
            false
          );
        },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  })(req, res, next);
});

// Baseline security headers (API-wide). Static file serving additionally sets
// X-Frame-Options: DENY on static responses. Kept dependency-free (vs helmet)
// — a strict CSP needs frontend testing before it can be enabled.
app.use(require("./utils/middleware/securityHeaders"));
app.use(bodyParser.text({ limit: FILE_LIMIT }));
app.use(bodyParser.json({ limit: FILE_LIMIT }));
app.use(
  bodyParser.urlencoded({
    limit: FILE_LIMIT,
    extended: true,
  })
);

if (!!process.env.ENABLE_HTTPS) {
  bootSSL(app, process.env.SERVER_PORT || 8686);
} else {
  require("@mintplex-labs/express-ws").default(app); // load WebSockets in non-SSL mode.
}

app.use("/api", apiRouter);
systemEndpoints(apiRouter);
extensionEndpoints(apiRouter);
workspaceEndpoints(apiRouter);
workspaceThreadEndpoints(apiRouter);
chatEndpoints(apiRouter);
adminEndpoints(apiRouter);
modelRouterEndpoints(apiRouter);
inviteEndpoints(apiRouter);
walletEndpoints(apiRouter);
embedManagementEndpoints(apiRouter);
utilEndpoints(apiRouter);
documentEndpoints(apiRouter);
filesystemEndpoints(apiRouter);
agentWebsocket(apiRouter);
agentSkillWhitelistEndpoints(apiRouter);
agentFileServerEndpoints(apiRouter);
experimentalEndpoints(apiRouter);
developerEndpoints(app, apiRouter);
communityHubEndpoints(apiRouter);
agentFlowEndpoints(apiRouter);
mcpServersEndpoints(apiRouter);
mobileEndpoints(apiRouter);
webPushEndpoints(apiRouter);
telegramEndpoints(apiRouter);
scheduledJobEndpoints(apiRouter);
outlookAgentEndpoints(apiRouter);
googleAgentSkillEndpoints(apiRouter);
memoryEndpoints(apiRouter);
featureEndpoints(apiRouter);
importChatgptEndpoints(apiRouter);
creditEndpoints(apiRouter);
paymentEndpoints(apiRouter);
// Background purchase-session sweeper (F8/AC10): no-op timer when the
// payments feature is disabled (no treasury configured). See
// server/endpoints/payments.js — housekeeping only, credits still flow
// through the same single redeem path as the confirm endpoint.
paymentSweeper();
// Externally facing embedder endpoints
embeddedEndpoints(apiRouter);

// Externally facing browser extension endpoints
browserExtensionEndpoints(apiRouter);

if (process.env.NODE_ENV !== "development") {
  const { MetaGenerator } = require("./utils/boot/MetaGenerator");
  const IndexPage = new MetaGenerator();

  app.use(
    express.static(path.resolve(__dirname, "public"), {
      extensions: ["js"],
      setHeaders: (res) => {
        // Disable I-framing of entire site UI
        res.removeHeader("X-Powered-By");
        res.setHeader("X-Frame-Options", "DENY");
      },
    })
  );

  app.get("/robots.txt", function (_, response) {
    response.type("text/plain");
    response.send("User-agent: *\nDisallow: /").end();
  });

  app.get("/manifest.json", async function (_, response) {
    IndexPage.generateManifest(response);
    return;
  });

  app.use("/", function (_, response) {
    IndexPage.generate(response);
    return;
  });
} else {
  // Debug route for development connections to vectorDBs
  apiRouter.post("/v/:command", async (request, response) => {
    try {
      const VectorDb = getVectorDbClass();
      const { command } = request.params;
      if (!Object.getOwnPropertyNames(VectorDb).includes(command)) {
        response.status(500).json({
          message: "invalid interface command",
          commands: Object.getOwnPropertyNames(VectorDb),
        });
        return;
      }

      try {
        const body = reqBody(request);
        const resBody = await VectorDb[command](body);
        response.status(200).json({ ...resBody });
      } catch (e) {
        // console.error(e)
        console.error(JSON.stringify(e));
        response.status(500).json({ error: e.message });
      }
      return;
    } catch (e) {
      console.error(e.message, e);
      response.sendStatus(500).end();
    }
  });
}

app.all("*", function (_, response) {
  response.sendStatus(404);
});

// In non-https mode we need to boot at the end since the server has not yet
// started and is `.listen`ing.
if (!process.env.ENABLE_HTTPS) bootHTTP(app, process.env.SERVER_PORT || 8686);
