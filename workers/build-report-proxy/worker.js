// const ORIGIN = "https://zheaisnsaabn-reports.pages.dev";
// const PREFIX = "/BuildReports";

// export default {
//   async fetch( request ) {
//     const url = new URL( request.url );

//     // /BuildReports (any case) → /BuildReports/ so relative links resolve
//     if ( url.pathname.toLowerCase() === PREFIX.toLowerCase() )
//       return Response.redirect( `${url.origin}${PREFIX}/${url.search}`, 301 );

//     const path     = url.pathname.slice( PREFIX.length ) || "/";
//     const response = await fetch( ORIGIN + path + url.search, { method: request.method, headers: request.headers } );

//     // Keep Pages' own redirects (e.g. /allure → /allure/) under the prefix
//     const location = response.headers.get( "Location" );
//     if ( !location ) return response;

//     const fixed  = new Headers( response.headers );
//     const target = new URL( location, ORIGIN );
//     fixed.set( "Location", `${url.origin}${PREFIX}${target.pathname}${target.search}` );
//     return new Response( response.body, { status: response.status, headers: fixed } );
//   }
// };

// Cloudflare Worker — hassanragai.dev/BuildReports/*
//
// Route:   hassanragai.dev/BuildReports*
// Binding: KV namespace "REPORTS"
//
// The root is an empty shell: it holds no report content, only this index and the
// proxy below. Each repo publishes its own data — its own Pages site, plus one KV
// entry per branch and one per Prod version:
//
//   key   = project:<slug>:<branch>         e.g. project:essentials:dev
//   key   = project:<slug>:prod:<version>   e.g. project:essentials:prod:0.9.0
//   value = {"name":"ZhEaIsNsAaBn.Essentials","slug":"essentials",
//            "origin":"https://zheaisnsaabn-reports-essentials.pages.dev",
//            "branch":"Dev","commit":"abc1234","status":"passed",
//            "updatedAt":"2026-11-28T03:00:00Z"}
//
//   /BuildReports/                        → index: every project, its branches, its Prod versions
//   /BuildReports/<slug>/                 → Prod (fallback Dev, then the legacy bare key)
//   /BuildReports/<slug>/dev|uat|prod/    → that branch's reports
//   /BuildReports/<slug>/prod/<version>/  → that Prod version's reports
//   /BuildReports/<slug>/<path>           → same as Prod, content path <path>
//
// The legacy key project:<slug> (written by CI before branches existed) still reads
// as the Dev entry; CI keeps writing it on Dev runs until every repo is on branch keys.

const Base         = "/BuildReports";
const KeyPrefix    = "project:";
const SlugFormat   = /^[a-z0-9][a-z0-9-]{0,62}$/;
const BranchNames  = [ "dev", "uat", "prod" ];
const VersionFormat = /^\d+\.\d+(?:\.\d+)?$/;   // package versions: 0.9.0

// Sunset ribbon logo (primary mark, 64px) as a data URI — the Worker has no
// static assets, so the logo is inlined. Same image as hassanragai.dev favicon.
const LOGO_DATA_URI = "data:image/png;base64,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";

export default {
    async fetch( request, env ) {
        const url = new URL( request.url );

        if ( url.pathname !== Base && !url.pathname.startsWith( Base + "/" ) ) { return new Response( "Not found", { status: 404 } ); }

        const rest = url.pathname.slice( Base.length );            // "", "/", "/essentials", "/essentials/dev", "/essentials/prod/0.9.0/coverage"
        if ( rest === "" ) { return Response.redirect( `${url.origin}${Base}/`, 301 ); }
        if ( rest === "/" ) { return renderIndex( env ); }

        const parts = rest.split( "/" ).slice( 1 );               // ["essentials", "dev", ...]
        const slugRaw = parts[ 0 ];
        const slug = slugRaw.toLowerCase();                          // /Essentials and /essentials both work
        if ( !SlugFormat.test( slug ) ) { return new Response( "Not found", { status: 404 } ); }

        // "/BuildReports/<slug>" (no trailing slash) → the Prod page, with a slash.
        if ( parts.length === 1 ) { return Response.redirect( `${url.origin}${Base}/${slugRaw}/${url.search}`, 301 ); }

        // Resolve which entry serves this path. Bare slug = Prod (fallback Dev, then the
        // legacy bare key). "dev"/"uat"/"prod" after the slug = that branch.
        // "prod/<version>" (version looks like 0.9.0) = that Prod version. Anything else
        // is a content path under Prod.
        const seg = parts[ 1 ];
        let entry, prefixParts, contentParts;
        if ( seg === "dev" || seg === "uat" || seg === "prod" ) {
            const maybeVersion = parts[ 2 ];
            if ( seg === "prod" && maybeVersion !== undefined && VersionFormat.test( maybeVersion ) ) {
                entry = await env.REPORTS.get( `${KeyPrefix}${slug}:prod:${maybeVersion}`, "json" );
                prefixParts = [ slugRaw, "prod", maybeVersion ];
                contentParts = parts.slice( 3 );
            } else {
                entry = await env.REPORTS.get( `${KeyPrefix}${slug}:${seg}`, "json" );
                prefixParts = [ slugRaw, seg ];
                contentParts = parts.slice( 2 );
            }
        } else {
            entry = await resolveProd( env, slug );
            prefixParts = [ slugRaw ];
            contentParts = parts.slice( 1 );
        }

        if ( !entry || !isAllowedOrigin( entry.origin ) ) { return new Response( "Unknown project", { status: 404 } ); }

        const publicPrefix = `${Base}/${prefixParts.join( "/" )}`;
        // A branch/version root without a trailing slash gets one, so relative links resolve.
        if ( contentParts.length === 0 && !url.pathname.endsWith( "/" ) ) {
            return Response.redirect( `${url.origin}${publicPrefix}/${url.search}`, 301 );
        }

        const target = new URL( "/" + contentParts.join( "/" ) + url.search, entry.origin );
        const upstream = await fetch( target.toString(), { method: request.method, headers: request.headers, redirect: "manual" } );

        // Keep redirects from the Pages site inside our path
        const location = upstream.headers.get( "Location" );
        if ( location && location.startsWith( "/" ) ) {
            const headers = new Headers( upstream.headers );
            headers.set( "Location", `${publicPrefix}${location}` );
            return new Response( upstream.body, { status: upstream.status, headers } );
        }

        return upstream;
    }
};


// Bare slug = Prod, falling back to Dev, then the legacy bare key (pre-branch CI).
async function resolveProd( env, slug ) {
    for ( const key of [ `${KeyPrefix}${slug}:prod`, `${KeyPrefix}${slug}:dev`, `${KeyPrefix}${slug}` ] ) {
        const entry = await env.REPORTS.get( key, "json" );
        if ( entry && isAllowedOrigin( entry.origin ) ) { return entry; }
    }
    return null;
}


// "project:<slug>" | "project:<slug>:<branch>" | "project:<slug>:prod:<version>"
function parseKey( name ) {
    const parts = name.split( ":" );
    if ( parts[ 0 ] !== "project" || !SlugFormat.test( parts[ 1 ] ) ) { return null; }
    if ( parts.length === 2 ) { return { slug: parts[ 1 ], kind: "legacy" }; }
    if ( parts.length === 3 && BranchNames.includes( parts[ 2 ] ) ) { return { slug: parts[ 1 ], kind: "branch", branch: parts[ 2 ] }; }
    if ( parts.length === 4 && parts[ 2 ] === "prod" && VersionFormat.test( parts[ 3 ] ) ) { return { slug: parts[ 1 ], kind: "version", version: parts[ 3 ] }; }
    return null;
}


// Only proxy to our own Pages sites — never an open proxy.
function isAllowedOrigin( origin ) {
    try {
        const u = new URL( origin );
        return u.protocol === "https:" && u.hostname.endsWith( ".pages.dev" );
    }
    catch { return false; }
}


async function renderIndex( env ) {
    const projects = new Map();   // slug → { slug, name, branches: {}, versions: [], legacy }
    let cursor;

    do {
        const page = await env.REPORTS.list( { prefix: KeyPrefix, cursor } );
        for ( const key of page.keys ) {
            const parsed = parseKey( key.name );
            if ( !parsed ) { continue; }
            const p = await env.REPORTS.get( key.name, "json" );
            if ( !p || !isAllowedOrigin( p.origin ) ) { continue; }
            let project = projects.get( parsed.slug );
            if ( !project ) { project = { slug: parsed.slug, name: p.name ?? parsed.slug, branches: {}, versions: [] }; projects.set( parsed.slug, project ); }
            if ( parsed.kind === "branch" ) { project.branches[ parsed.branch ] = p; }
            else if ( parsed.kind === "version" ) { project.versions.push( { version: parsed.version, entry: p } ); }
            else { project.legacy = p; }
        }
        cursor = page.list_complete ? undefined : page.cursor;
    } while ( cursor );

    const sorted = [ ...projects.values() ].sort( ( a, b ) => String( a.name ).localeCompare( String( b.name ) ) );

    const cards = sorted.map( project => {
        // The card is the Prod entry (the public face); Dev fills in until the first Prod run.
        const prod = project.branches.prod ?? project.branches.dev ?? project.legacy;
        if ( !prod ) { return ""; }
        const slug    = esc( project.slug );
        const status  = esc( prod.status ?? "unknown" );
        const updated = prod.updatedAt ? esc( new Date( prod.updatedAt ).toUTCString() ) : "—";
        const branchLinks = BranchNames
            .filter( b => project.branches[ b ] )
            .map( b => {
                const e = project.branches[ b ];
                return `<a href="${Base}/${slug}/${b}/">${b} · <span class="pill ${esc( e.status ?? "unknown" )}">${esc( e.status ?? "unknown" )}</span></a>`;
            } ).join( " " );
        project.versions.sort( ( a, b ) => a.version.localeCompare( b.version, undefined, { numeric: true } ) );
        const versionLinks = project.versions
            .map( v => `<a href="${Base}/${slug}/prod/${esc( v.version )}/">${esc( v.version )}</a>` )
            .join( " " );
        return `
      <div class="card">
        <a class="card-main" href="${Base}/${slug}/">
          <div class="top"><h2>${esc( project.name )}</h2><span class="pill ${status}">${status}</span></div>
          <img class="badge" src="${Base}/${slug}/sonar/alert_status.svg" alt="" onerror="this.remove()">
          <p>Prod · <code>${esc( String( prod.commit ?? "" ).slice( 0, 7 ) )}</code></p>
          <p class="muted">Updated ${updated}</p>
        </a>
        ${branchLinks ? `<p class="branches">${branchLinks}</p>` : ""}
        ${versionLinks ? `<p class="versions">Versions: ${versionLinks}</p>` : ""}
      </div>`;
    } ).join( "" );


    // Branded 2026-11-25 to match hassanragai.dev: dark Sunset theme
    // (bg #0a0d10, card #12171f, amber #fbbf24 -> rose #fb7185), ribbon logo
    // as an inlined data URI (LOGO_DATA_URI) — the Worker has no static assets.
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0a0d10">
<title>Build reports</title>
<link rel="icon" href="${LOGO_DATA_URI}">
<style>
  :root { color-scheme: dark; --bg:#0a0d10; --card:#12171f; --text:#e8edf3; --muted:#a7b2c0; --faint:#6e7b8c; --line:#232b36; --amber:#fbbf24; --orange:#f97316; --rose:#fb7185; --rose-deep:#f43f5e; --green:#3ddc84; }
  * { box-sizing: border-box; }
  body { margin:0; font:15px/1.5 system-ui, sans-serif; background:var(--bg); color:var(--text); }
  main { max-width:960px; margin:0 auto; padding:40px 20px; }
  header.brand { display:flex; align-items:center; gap:12px; margin-bottom:28px; }
  header.brand img { width:36px; height:36px; flex:none; border-radius:8px; }
  header.brand a { color:var(--text); font-weight:700; text-decoration:none; }
  header.brand a:hover { color:var(--amber); }
  header.brand span { color:var(--faint); font-size:.9rem; }
  .rule { height:3px; border:0; border-radius:2px; margin:0 0 28px; background:linear-gradient(90deg, var(--amber), var(--orange), var(--rose), var(--rose-deep)); }
  h1 { margin:0 0 4px; font-size:24px; }
  .muted { color:var(--muted); }
  .grid { display:grid; gap:16px; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); margin-top:24px; }
  .card { padding:18px; background:var(--card); border:1px solid var(--line); border-radius:12px;
          color:inherit; transition:border-color .15s; }
  .card:hover { border-color:var(--rose); }
  .card-main { display:block; color:inherit; text-decoration:none; }
  .branches, .versions { font-size:.85rem; border-top:1px solid var(--line); padding-top:8px; }
  .branches a, .versions a { color:var(--amber); text-decoration:none; margin-right:10px; }
  .branches a:hover, .versions a:hover { text-decoration:underline; }
  .branches .pill, .versions .pill { margin-left:2px; }
  .top { display:flex; justify-content:space-between; align-items:center; gap:8px; }
  h2 { margin:0; font-size:17px; }
  p { margin:6px 0 0; }
  .badge { display:block; margin-top:10px; height:20px; }
  .pill { font-size:12px; padding:2px 8px; border-radius:999px; border:1px solid var(--line); }
  .pill.passed { border-color:var(--green); color:var(--green); }
  .pill.failed { border-color:var(--rose-deep); color:var(--rose); }
  footer { margin-top:40px; font-size:.85rem; color:var(--muted); }
  footer a { color:var(--amber); }
</style>
</head>
<body>
<main>
  <header class="brand">
    <a href="https://hassanragai.dev/"><img src="${LOGO_DATA_URI}" alt="ZhEaIsNsAaBn ribbon logo" width="36" height="36"></a>
    <a href="https://hassanragai.dev/">hassanragai.dev</a>
    <span>/ BuildReports</span>
  </header>
  <hr class="rule">
  <h1>Build reports</h1>
  <p class="muted">Test, coverage and SonarQube reports for each project.</p>
  <div class="grid">${cards || '<p class="muted">No projects registered yet.</p>'}</div>
  <footer>Source and CI runs: <a href="https://github.com/ZHEAISNSAABN">GitHub</a></footer>
</main>
</body>
</html>`;


    return new Response( html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "max-age=60" } } );
}


function esc( value ) {
    return String( value ).replace( /[&<>"']/g, c => ( { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } )[ c ] );
}
