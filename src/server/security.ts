/**
 * Server-side request security guard:
 * 1. Blocks automated vulnerability scanner & exploit probe paths.
 * 2. Geo-blocks all countries except United States (US) and Nepal (NP).
 * 3. Blocks unwanted bots, AI scrapers, SEO crawlers, headless tools, and empty User-Agents
 *    while preserving legitimate search engines (Googlebot, Bingbot, DuckDuckBot, Applebot).
 */

export const ALLOWED_COUNTRIES = new Set(["US", "NP"]);

type RequestWithCf = Request & {
  cf?: {
    country?: string;
  };
};

// Trusted search engine crawlers allowed for SEO (still subject to geo-check).
const TRUSTED_SEARCH_BOT_PATTERNS: readonly RegExp[] = [
  /googlebot/i,
  /google-inspectiontool/i,
  /adsbot-google/i,
  /mediapartners-google/i,
  /bingbot/i,
  /adidxbot/i,
  /duckduckbot/i,
  /applebot(?!-extended)/i,
  /\bslurp\b/i,
];

// Explicit blocklist: AI scrapers, SEO/backlink crawlers, vulnerability scanners,
// headless automation frameworks, and scripted HTTP clients.
const BLOCKED_BOT_PATTERNS: readonly RegExp[] = [
  // AI training & scraping bots
  /gptbot/i,
  /chatgpt-user/i,
  /oai-searchbot/i,
  /google-extended/i,
  /applebot-extended/i,
  /claudebot/i,
  /claude-web/i,
  /anthropic-ai/i,
  /\bccbot\b/i,
  /bytespider/i,
  /bytedance/i,
  /amazonbot/i,
  /facebookbot/i,
  /meta-externalagent/i,
  /meta-externalfetcher/i,
  /perplexitybot/i,
  /cohere-ai/i,
  /diffbot/i,
  /omgili/i,
  /youbot/i,
  /timpibot/i,
  /imagesiftbot/i,
  /ai2bot/i,
  /duckassistbot/i,
  /petalbot/i,
  /pangubot/i,
  /webz\.io/i,
  /kangaroo bot/i,
  /friendlycrawler/i,

  // Aggressive SEO, backlink, and commercial scraping bots
  /ahrefsbot/i,
  /semrushbot/i,
  /mj12bot/i,
  /dotbot/i,
  /blexbot/i,
  /dataforseobot/i,
  /sogou/i,
  /yandex/i,
  /baiduspider/i,
  /seznambot/i,
  /barkrowler/i,
  /seekport/i,
  /zoominfobot/i,
  /megaindex/i,
  /serpstatbot/i,
  /mauibot/i,
  /turnitinbot/i,
  /velenpublicwebcrawler/i,
  /rogerbot/i,
  /exabot/i,
  /gigabot/i,
  /spinn3r/i,
  /ia_archiver/i,
  /archive\.org_bot/i,
  /siteauditbot/i,
  /screaming frog/i,
  /httrack/i,
  /webcopier/i,
  /offline explorer/i,
  /teleport/i,
  /webzip/i,
  /linkdexbot/i,
  /sistrix/i,
  /coccocbot/i,
  /qwantify/i,
  /mail\.ru/i,
  /netcraft/i,
  /babbar/i,
  /censys/i,
  /shodan/i,
  /internetmeasurement/i,
  /expanse/i,
  /paloaltonetworks/i,

  // Vulnerability scanners & attack tools
  /nikto/i,
  /sqlmap/i,
  /\bnmap\b/i,
  /masscan/i,
  /zgrab/i,
  /zmap/i,
  /acunetix/i,
  /nessus/i,
  /openvas/i,
  /wpscan/i,
  /nuclei/i,
  /\bffuf\b/i,
  /gobuster/i,
  /dirbuster/i,
  /\bdirb\b/i,
  /hydra/i,
  /medusa/i,
  /burpsuite/i,
  /w3af/i,
  /havij/i,
  /netsparker/i,
  /qualys/i,
  /jaeles/i,
  /feroxbuster/i,
  /whatweb/i,
  /l9explore/i,
  /l9tcpid/i,

  // Headless automation & scripting HTTP clients
  /scrapy/i,
  /headlesschrome/i,
  /phantomjs/i,
  /puppeteer/i,
  /playwright/i,
  /selenium/i,
  /webdriver/i,
  /python-requests/i,
  /python-urllib/i,
  /python-httpx/i,
  /aiohttp/i,
  /pycurl/i,
  /go-http-client/i,
  /^java\//i,
  /apache-httpclient/i,
  /libwww-perl/i,
  /lwp-trivial/i,
  /^curl\//i,
  /^wget\//i,
  /httpie/i,
  /node-fetch/i,
  /^undici/i,
  /^axios\//i,
  /guzzlehttp/i,
  /^php\//i,
  /mechanize/i,
  /colly/i,
];

// Generic catch-all for unlisted automated bots, crawlers, spiders, and scrapers.
const GENERIC_BOT_PATTERN =
  /(?:bot|crawler|spider|scraper|fetcher|harvester|archiver|slurp)(?=\b|\/|\d|$)/i;

// Automated exploit & scanner probe paths.
const BLOCKED_PROBE_PATH_PATTERNS: readonly RegExp[] = [
  /^\/wp-(?:admin|login|content|includes|json|config)/i,
  /^\/wordpress(?:\/|$)/i,
  /^\/xmlrpc\.php$/i,
  /^\/phpmyadmin(?:\/|$)/i,
  /^\/pma(?:\/|$)/i,
  /^\/phpinfo/i,
  /^\/cgi-bin(?:\/|$)/i,
  /^\/vendor\/phpunit/i,
  /^\/boaform(?:\/|$)/i,
  /^\/actuator(?:\/|$)/i,
  /^\/solr(?:\/|$)/i,
  /^\/manager\/html/i,
  /^\/\.(?:env|git|svn|hg|aws|ssh|htaccess|htpasswd|DS_Store)/i,
  /\.(?:php|asp|aspx|jsp|cgi|sql|bak|old|env|ini|log)$/i,
];

/**
 * Extracts the visitor's 2-letter ISO country code from trusted edge headers.
 * Prioritizes platform-injected unspoofable headers (Cloudflare Workers `request.cf`,
 * Vercel `x-vercel-ip-country`, Cloudflare `cf-ipcountry`, CloudFront, Fly.io).
 */
export function getRequestCountry(request: Request): string | null {
  const rawCountry =
    (request as RequestWithCf).cf?.country ||
    request.headers.get("x-vercel-ip-country") ||
    request.headers.get("cf-ipcountry") ||
    request.headers.get("cloudfront-viewer-country") ||
    request.headers.get("fly-client-country") ||
    request.headers.get("x-country-code") ||
    request.headers.get("x-geo-country") ||
    null;

  if (!rawCountry) return null;
  const normalized = rawCountry.trim().toUpperCase();
  return normalized.length > 0 ? normalized : null;
}

export function isBlockedCountry(country: string | null): boolean {
  if (!country) return false;
  return !ALLOWED_COUNTRIES.has(country);
}

export function isBlockedProbePath(pathname: string): boolean {
  return BLOCKED_PROBE_PATH_PATTERNS.some((pattern) => pattern.test(pathname));
}

export function isBlockedBot(userAgent: string | null): boolean {
  if (!userAgent || userAgent.trim().length === 0) {
    return true;
  }

  const ua = userAgent.trim();

  if (BLOCKED_BOT_PATTERNS.some((pattern) => pattern.test(ua))) {
    return true;
  }

  if (TRUSTED_SEARCH_BOT_PATTERNS.some((pattern) => pattern.test(ua))) {
    return false;
  }

  return GENERIC_BOT_PATTERN.test(ua);
}

function wantsJson(request: Request, pathname: string): boolean {
  if (pathname.startsWith("/api/")) return true;
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("application/json") && !accept.includes("text/html");
}

function buildBlockedHtml(title: string, message: string, detail: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>${title} | Store Fronts Of Dallas</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 1.5rem;
        background: #0b0f17;
        color: #f8fafc;
        font: 15px/1.6 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .card {
        max-width: 30rem;
        width: 100%;
        padding: 2rem;
        border-radius: 1rem;
        background: #121826;
        border: 1px solid rgba(255, 255, 255, 0.1);
        text-align: center;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
      }
      .badge {
        display: inline-block;
        padding: 0.25rem 0.75rem;
        border-radius: 9999px;
        font-size: 0.75rem;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #fca5a5;
        background: rgba(239, 68, 68, 0.14);
        border: 1px solid rgba(239, 68, 68, 0.3);
        margin-bottom: 1rem;
      }
      h1 {
        margin: 0 0 0.75rem;
        font-size: 1.4rem;
        line-height: 1.25;
      }
      p {
        margin: 0 0 1rem;
        color: #cbd5e1;
      }
      .detail {
        margin: 0;
        font-size: 0.85rem;
        color: #94a3b8;
      }
      a {
        color: #f8fafc;
        font-weight: 600;
        text-decoration: underline;
      }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="badge">403 Forbidden</div>
      <h1>${title}</h1>
      <p>${message}</p>
      <p class="detail">${detail}</p>
    </main>
  </body>
</html>`;
}

function buildBlockedResponse(
  request: Request,
  pathname: string,
  reason: "country" | "bot" | "probe",
): Response {
  const headers: Record<string, string> = {
    "cache-control": "no-store, private",
    "x-robots-tag": "noindex, nofollow",
    "x-content-type-options": "nosniff",
  };

  if (wantsJson(request, pathname)) {
    const errorMessage =
      reason === "country"
        ? "Access restricted: this website is only available in the United States and Nepal."
        : "Access denied: automated or unauthorized request blocked.";
    return new Response(JSON.stringify({ success: false, error: errorMessage }), {
      status: 403,
      headers: {
        ...headers,
        "content-type": "application/json; charset=utf-8",
      },
    });
  }

  const html =
    reason === "country"
      ? buildBlockedHtml(
          "Region Not Supported",
          "Store Fronts Of Dallas is currently accessible only from the United States and Nepal.",
          'If you are in the Dallas–Fort Worth area using a VPN, please disable your VPN or call us at <a href="tel:+14693605805">(469) 360-5805</a>.',
        )
      : buildBlockedHtml(
          "Access Denied",
          "Automated bots, scrapers, and unauthorized requests are not permitted on this website.",
          'For commercial glass service in Dallas–Fort Worth, please call <a href="tel:+14693605805">(469) 360-5805</a>.',
        );

  return new Response(html, {
    status: 403,
    headers: {
      ...headers,
      "content-type": "text/html; charset=utf-8",
    },
  });
}

/**
 * Evaluates an incoming request against probe-path, geo-country, and bot-blocking policies.
 * Returns a 403 Response if blocked, or null if the request is allowed to proceed.
 */
export function enforceRequestSecurity(request: Request): Response | null {
  const url = new URL(request.url);
  const pathname = url.pathname;

  // Always let compliant robots read robots.txt
  if (pathname === "/robots.txt") {
    return null;
  }

  // 1. Block known exploit / vulnerability scanner probe paths
  if (isBlockedProbePath(pathname)) {
    return buildBlockedResponse(request, pathname, "probe");
  }

  // 2. Geo-block all countries except United States (US) and Nepal (NP)
  const country = getRequestCountry(request);
  if (isBlockedCountry(country)) {
    return buildBlockedResponse(request, pathname, "country");
  }

  // 3. Block unwanted bots, AI scrapers, SEO crawlers, and empty User-Agents
  const userAgent = request.headers.get("user-agent");
  if (isBlockedBot(userAgent)) {
    return buildBlockedResponse(request, pathname, "bot");
  }

  return null;
}
