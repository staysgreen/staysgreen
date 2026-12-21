// k6 load test for StaysGreen.
//
// Scenarios: API health, public status page, public feed/badge/JSON APIs, and
// authenticated list endpoints. Thresholds enforce latency and error budgets.
//
// Required environment:
//   STATUSPAGE_SLUG   slug of an existing public status page
// Optional environment:
//   API_URL           API base URL (default http://localhost:3000)
//   STATUSPAGE_URL    status-page app base URL (default http://localhost:3002)
//   AUTH_TOKEN        JWT from POST /v1/auth/login; enables authenticated scenario
//   WORKSPACE_ID      optional x-workspace-id header for the authenticated scenario
//   DURATION          scenario duration (default 30s)
//   RATE_SCALE        multiply all arrival rates, e.g. 0.5 or 2 (default 1)
//   TIMEOUT           per-request timeout (default 10s)
//   INSECURE_SKIP_TLS_VERIFY  "true" to accept self-signed staging certs
//
// Example:
//   STATUSPAGE_SLUG=status k6 run scripts/loadtest.js
//   AUTH_TOKEN=... STATUSPAGE_SLUG=status k6 run scripts/loadtest.js
//
// See docs/performance.md for interpretation and tuning guidance.

import http from "k6/http";
import { check } from "k6";

const API_URL = (__ENV.API_URL || "http://localhost:3000").replace(/\/+$/, "");
const STATUSPAGE_URL = (__ENV.STATUSPAGE_URL || "http://localhost:3002").replace(/\/+$/, "");
const SLUG = __ENV.STATUSPAGE_SLUG;
if (!SLUG) {
  throw new Error(
    "STATUSPAGE_SLUG is required. Set it to the slug of an existing public status page (snapshot data is fine).",
  );
}
const SLUG_PATH = encodeURIComponent(SLUG);
const AUTH_TOKEN = __ENV.AUTH_TOKEN || "";
const WORKSPACE_ID = __ENV.WORKSPACE_ID || "";
const DURATION = __ENV.DURATION || "30s";
const TIMEOUT = __ENV.TIMEOUT || "10s";
const INSECURE_SKIP_TLS_VERIFY = (__ENV.INSECURE_SKIP_TLS_VERIFY || "").toLowerCase() === "true";

function rateScale(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}
const RATE_SCALE = rateScale(__ENV.RATE_SCALE);

function headerValue(headers, name) {
  const direct = headers[name];
  if (direct !== undefined) return String(direct);
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) return String(headers[key]);
  }
  return "";
}

function jsonResult(response, fn) {
  try {
    return fn(response.json());
  } catch (_err) {
    return false;
  }
}

function arrivalScenario(execName, baseRate) {
  const rate = Math.max(1, Math.round(baseRate * RATE_SCALE));
  return {
    executor: "constant-arrival-rate",
    exec: execName,
    rate,
    timeUnit: "1s",
    duration: DURATION,
    preAllocatedVUs: Math.max(5, rate * 2),
    maxVUs: Math.max(20, rate * 10),
    gracefulStop: "5s",
  };
}

const scenarios = {
  health: arrivalScenario("health", 5),
  public_page: arrivalScenario("publicPage", 2),
  public_json: arrivalScenario("publicJson", 2),
  public_feed: arrivalScenario("publicFeed", 1),
  public_badge: arrivalScenario("publicBadge", 1),
};

if (AUTH_TOKEN) {
  scenarios.authenticated = arrivalScenario("authenticated", 2);
}

const thresholds = {
  checks: ["rate>0.99"],
  http_req_failed: ["rate<0.01"],
  http_req_duration: ["p(95)<500", "p(99)<1000"],
  "http_req_duration{scenario:health}": ["p(95)<100", "p(99)<250"],
  "http_req_duration{scenario:public_page}": ["p(95)<800", "p(99)<1500"],
  "http_req_duration{scenario:public_json}": ["p(95)<300", "p(99)<750"],
  "http_req_duration{scenario:public_feed}": ["p(95)<400", "p(99)<900"],
  "http_req_duration{scenario:public_badge}": ["p(95)<300", "p(99)<750"],
  "http_req_duration{scenario:authenticated}": ["p(95)<500", "p(99)<1200"],
};
if (!AUTH_TOKEN) {
  delete thresholds["http_req_duration{scenario:authenticated}"];
}

export const options = {
  scenarios,
  thresholds,
  insecureSkipTLSVerify: INSECURE_SKIP_TLS_VERIFY,
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

const AUTH_ENDPOINTS = [
  { name: "auth-me", path: "/v1/auth/me" },
  { name: "monitors", path: "/v1/monitors" },
  { name: "monitors-uptime", path: "/v1/monitors?include=uptime" },
  { name: "status-pages", path: "/v1/status-pages" },
  { name: "notification-channels", path: "/v1/notification-channels" },
  { name: "maintenance-windows", path: "/v1/maintenance-windows" },
  { name: "notifications", path: "/v1/notifications?limit=20" },
];

export function health() {
  const res = http.get(`${API_URL}/health`, {
    tags: { endpoint: "health" },
    timeout: TIMEOUT,
  });
  check(res, {
    "health: status 200": (r) => r.status === 200,
    "health: status ok": (r) => jsonResult(r, (body) => body && body.status === "ok"),
  });
}

export function publicPage() {
  const res = http.get(`${STATUSPAGE_URL}/${SLUG_PATH}`, {
    tags: { endpoint: "status-page" },
    timeout: TIMEOUT,
  });
  check(res, {
    "status page: status 200": (r) => r.status === 200,
    "status page: html content type": (r) =>
      headerValue(r.headers, "content-type").toLowerCase().indexOf("text/html") !== -1,
    "status page: non-empty body": (r) => typeof r.body === "string" && r.body.length > 0,
  });
}

export function publicJson() {
  const statusRes = http.get(`${API_URL}/v1/public/status-pages/${SLUG_PATH}`, {
    tags: { endpoint: "public-status-json" },
    timeout: TIMEOUT,
  });
  check(statusRes, {
    "public JSON: status 200": (r) => r.status === 200,
    "public JSON: slug matches": (r) => jsonResult(r, (body) => body && body.slug === SLUG),
    "public JSON: monitors array": (r) =>
      jsonResult(r, (body) => body && Array.isArray(body.monitors)),
  });

  const historyRes = http.get(`${API_URL}/v1/public/status-pages/${SLUG_PATH}/history?page=1`, {
    tags: { endpoint: "public-history-json" },
    timeout: TIMEOUT,
  });
  check(historyRes, {
    "public history JSON: status 200": (r) => r.status === 200,
    "public history JSON: monitor data": (r) =>
      jsonResult(
        r,
        (body) =>
          body &&
          Array.isArray(body.monitors) &&
          body.incidents &&
          Array.isArray(body.incidents.items),
      ),
  });
}

export function publicFeed() {
  const apiRes = http.get(`${API_URL}/v1/public/status-pages/${SLUG_PATH}/feed`, {
    tags: { endpoint: "public-feed-api" },
    timeout: TIMEOUT,
  });
  check(apiRes, {
    "feed API: status 200": (r) => r.status === 200,
    "feed API: rss content type": (r) =>
      headerValue(r.headers, "content-type").toLowerCase().indexOf("application/rss+xml") !== -1,
    "feed API: rss body": (r) => typeof r.body === "string" && r.body.indexOf("<rss") !== -1,
  });

  const pageRes = http.get(`${STATUSPAGE_URL}/${SLUG_PATH}/feed.xml`, {
    tags: { endpoint: "status-page-feed" },
    timeout: TIMEOUT,
  });
  check(pageRes, {
    "feed status page: status 200": (r) => r.status === 200,
    "feed status page: rss body": (r) =>
      typeof r.body === "string" && r.body.indexOf("<rss") !== -1,
  });
}

export function publicBadge() {
  const query = "?style=flat&uptime=24h";
  const apiRes = http.get(`${API_URL}/v1/public/status-pages/${SLUG_PATH}/badge.svg${query}`, {
    tags: { endpoint: "public-badge-api" },
    timeout: TIMEOUT,
  });
  check(apiRes, {
    "badge API: status 200": (r) => r.status === 200,
    "badge API: svg content type": (r) =>
      headerValue(r.headers, "content-type").toLowerCase().indexOf("image/svg+xml") !== -1,
    "badge API: svg body": (r) => typeof r.body === "string" && r.body.indexOf("<svg") !== -1,
  });

  const pageRes = http.get(`${STATUSPAGE_URL}/${SLUG_PATH}/badge.svg${query}`, {
    tags: { endpoint: "status-page-badge" },
    timeout: TIMEOUT,
  });
  check(pageRes, {
    "badge status page: status 200": (r) => r.status === 200,
    "badge status page: svg body": (r) =>
      typeof r.body === "string" && r.body.indexOf("<svg") !== -1,
  });
}

export function authenticated() {
  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${AUTH_TOKEN}`,
  };
  if (WORKSPACE_ID) headers["X-Workspace-Id"] = WORKSPACE_ID;

  for (const endpoint of AUTH_ENDPOINTS) {
    const res = http.get(`${API_URL}${endpoint.path}`, {
      headers,
      tags: { endpoint: endpoint.name },
      timeout: TIMEOUT,
    });
    const results = {};
    results[`${endpoint.name}: status 200`] = (r) => r.status === 200;
    results[`${endpoint.name}: valid json`] = (r) =>
      jsonResult(r, () => true);
    check(res, results);
  }
}
