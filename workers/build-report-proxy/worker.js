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

// The index reads the registry through a short-lived cache with a KV snapshot
// behind it, never a bare list per request: KV list has its own daily
// free-tier quota (1,000/day), and once it is exhausted list throws — an
// unguarded call took /BuildReports/ down with a 1101 while direct project
// URLs (plain reads) kept serving (2026-12-10 outage). One list per isolate
// per TTL, the last good registry snapshotted into KV, stale served on any
// list failure, and a degraded 503 page only when no registry exists at all.
const SnapshotKey     = "meta:reports-registry-snapshot";
const RegistryTtlMs   = 60_000;
const RegistryRetryMs = 30_000;
const registryCaches  = new WeakMap();   // env.REPORTS → { at, failedAt, projects }

// Sunset ribbon logo (primary mark, 64px) as a data URI — the Worker has no
// static assets, so the logo is inlined. Same image as hassanragai.dev favicon.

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
                entry = await safeGet( env, `${KeyPrefix}${slug}:prod:${maybeVersion}` );
                prefixParts = [ slugRaw, "prod", maybeVersion ];
                contentParts = parts.slice( 3 );
            } else {
                entry = await safeGet( env, `${KeyPrefix}${slug}:${seg}` );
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


// A registry read that never throws: one malformed KV value (get with
// "json" rejects on invalid JSON) must not take a project route down.
async function safeGet( env, key ) {
    try { return await env.REPORTS.get( key, "json" ); }
    catch { console.error( `Skipping unreadable registry entry: ${key}` ); return null; }
}


// Bare slug = Prod, falling back to Dev, then the legacy bare key (pre-branch CI).
async function resolveProd( env, slug ) {
    for ( const key of [ `${KeyPrefix}${slug}:prod`, `${KeyPrefix}${slug}:dev`, `${KeyPrefix}${slug}` ] ) {
        const entry = await safeGet( env, key );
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


// The project registry behind the index, through the isolate cache and the
// KV snapshot (see SnapshotKey): a fresh cache answers directly, a stale one
// refreshes with one list, and a failed list serves the stale registry — or
// the snapshot on a cold isolate — instead of throwing. Returns null only
// when no registry is available at all; the index then degrades to a 503
// page while direct project URLs keep serving from plain reads.
async function readProjects( env ) {
    const cache = registryCaches.get( env.REPORTS );
    const now = Date.now();
    if ( cache && now - cache.at < RegistryTtlMs ) { return cache.projects; }
    if ( cache && cache.failedAt && now - cache.failedAt < RegistryRetryMs ) { return cache.projects; }

    try {
        const entries = await readRegistryEntries( env );
        const projects = buildProjects( entries );
        registryCaches.set( env.REPORTS, { at: now, failedAt: 0, projects } );
        await writeSnapshot( env, entries );
        return projects;
    } catch ( err ) {
        console.error( `Registry list failed, serving stale registry: ${err}` );
        if ( cache ) { cache.failedAt = now; return cache.projects; }
        const snapshot = await safeGet( env, SnapshotKey );
        const projects = snapshot && snapshot.entries && typeof snapshot.entries === "object"
            ? buildProjects( Object.entries( snapshot.entries ) )
            : null;
        registryCaches.set( env.REPORTS, { at: 0, failedAt: now, projects } );
        return projects;
    }
}


// One list pass over the registry keys with a guarded read per key. Throws
// only when the list itself fails; callers decide what stale means.
async function readRegistryEntries( env ) {
    const entries = [];
    let cursor;

    do {
        const page = await env.REPORTS.list( { prefix: KeyPrefix, cursor } );
        const read = await Promise.all( page.keys.map( async key => [ key.name, await safeGet( env, key.name ) ] ) );
        for ( const [ name, value ] of read ) { if ( value ) { entries.push( [ name, value ] ); } }
        cursor = page.list_complete ? undefined : page.cursor;
    } while ( cursor );

    return entries;
}


// Persist the last good registry next to the entries it mirrors, so a cold
// isolate can serve it while list is unavailable. Best-effort: a failed
// snapshot write never fails the request that refreshed the registry.
async function writeSnapshot( env, entries ) {
    try {
        if ( typeof env.REPORTS.put !== "function" ) { return; }
        // Writes share the daily free-tier quota with the publisher's
        // registry writes, so only spend one when the registry changed:
        // an unchanged refresh costs one extra read, never a write.
        const fresh = Object.fromEntries( [ ...entries ].sort( ( a, b ) => a[ 0 ].localeCompare( b[ 0 ] ) ) );
        const existing = await safeGet( env, SnapshotKey );
        const stored = existing && existing.entries && typeof existing.entries === "object"
            ? Object.fromEntries( Object.entries( existing.entries ).sort( ( a, b ) => a[ 0 ].localeCompare( b[ 0 ] ) ) )
            : null;
        if ( stored && JSON.stringify( stored ) === JSON.stringify( fresh ) ) { return; }
        await env.REPORTS.put( SnapshotKey, JSON.stringify( { at: Date.now(), entries: fresh } ) );
    } catch ( err ) {
        console.error( `Registry snapshot write failed: ${err}` );
    }
}


// Group raw [key, entry] pairs into the sorted project list the index shows.
function buildProjects( entries ) {
    const projects = new Map();   // slug → { slug, name, branches: {}, versions: [], legacy }

    for ( const [ name, p ] of entries ) {
        const parsed = parseKey( name );
        if ( !parsed ) { continue; }
        if ( !p || !isAllowedOrigin( p.origin ) ) { continue; }
        let project = projects.get( parsed.slug );
        if ( !project ) { project = { slug: parsed.slug, name: p.name ?? parsed.slug, branches: {}, versions: [] }; projects.set( parsed.slug, project ); }
        if ( parsed.kind === "branch" ) { project.branches[ parsed.branch ] = p; }
        else if ( parsed.kind === "version" ) { project.versions.push( { version: parsed.version, entry: p } ); }
        else { project.legacy = p; }
    }

    return [ ...projects.values() ].sort( ( a, b ) => String( a.name ).localeCompare( String( b.name ) ) );
}


async function renderIndex( env ) {
    const sorted = await readProjects( env );
    const degraded = sorted === null;

    const cards = degraded
        ? '<p class="muted">The project index is temporarily unavailable — the registry could not be listed. Direct project URLs (for example /BuildReports/essentials/) still work; this index returns on its own once listing recovers.</p>'
        : sorted.map( project => {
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
        // Cross-link to the package documentation (short name = id without
        // the ZhEaIsNsAaBn. prefix, case kept, as published under /Documentations/).
        const shortName = String( project.name ?? "" ).startsWith( "ZhEaIsNsAaBn." )
            ? String( project.name ).slice( "ZhEaIsNsAaBn.".length ) : "";
        const docsHref = shortName
            ? `https://hassanragai.dev/Documentations/${esc( shortName )}/`
            : "https://hassanragai.dev/Documentations/";
        return `
      <div class="card">
        <a class="card-main" href="${Base}/${slug}/">
          <div class="top"><h2>${esc( project.name )}</h2><span class="pill ${status}">${status}</span></div>
          <img class="badge" src="${Base}/${slug}/sonar/alert_status.svg" alt="" onerror="this.remove()">
          <p>Prod · <code>${esc( String( prod.commit ?? "" ).slice( 0, 7 ) )}</code></p>
          <p class="muted">Updated ${updated}</p>
        </a>
        <p class="branches"><a href="${docsHref}">Documentation</a></p>
        ${branchLinks ? `<p class="branches">${branchLinks}</p>` : ""}
        ${versionLinks ? `<p class="versions">Versions: ${versionLinks}</p>` : ""}
      </div>`;
    } ).join( "" );


    // Branded with the UiKit Sunset theme, linked from the kit like the
    // zhpublish pages behind this proxy — one source for tokens, focus
    // ring and selection. Layout-only CSS stays inline below.
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#15121A">
<meta name="description" content="Test, coverage and SonarQube build reports for each ZhEaIsNsAaBn project.">
<title>Build reports</title>
<link rel="icon" href="https://hassanragai.dev/uikit/brand/logo/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="https://hassanragai.dev/uikit/brand/logo/ribbon-tile-32.png">
<link rel="apple-touch-icon" href="https://hassanragai.dev/uikit/brand/logo/ribbon-tile-180.png">
<link rel="stylesheet" href="https://hassanragai.dev/uikit/themes/sunset.css">
<style>
  body { margin:0; font:15px/1.5 system-ui, sans-serif; }
  main { max-width:960px; margin:0 auto; padding:40px 20px; }
  header.brand { display:flex; align-items:center; gap:12px; margin-bottom:28px; }
  header.brand img { width:36px; height:36px; flex:none; border-radius:8px; }
  header.brand a { color:var(--zh-text); font-weight:700; text-decoration:none; display:inline-flex; align-items:center; gap:12px; }
  header.brand a:hover { color:var(--zh-amber); }
  header.brand span { color:var(--zh-faint); font-size:.9rem; }
  nav.cross-nav { margin-inline-start:auto; display:inline-flex; border:1px solid var(--zh-line); border-radius:999px; overflow:hidden; }
  nav.cross-nav a { padding:5px 14px; font-weight:600; font-size:.9rem; color:var(--zh-muted); }
  nav.cross-nav a:hover { color:var(--zh-text); background:var(--zh-surface-muted); }
  nav.cross-nav a[aria-current="page"] { color:var(--zh-amber); background:color-mix(in srgb, var(--zh-amber) 16%, transparent); }
  .rule { height:3px; border:0; border-radius:2px; margin:0 0 28px; background:var(--zh-gradient); }
  h1 { margin:0 0 4px; font-size:24px; }
  .muted { color:var(--zh-muted); }
  .grid { display:grid; gap:16px; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); margin-top:24px; }
  .card { padding:18px; background:var(--zh-surface); border:1px solid var(--zh-line); border-radius:12px; color:inherit; transition:border-color .15s; }
  .card:hover { border-color:var(--zh-rose); }
  .card-main { display:block; color:inherit; text-decoration:none; }
  .branches, .versions { font-size:.85rem; border-top:1px solid var(--zh-line); padding-top:8px; }
  .branches a, .versions a { color:var(--zh-amber); text-decoration:none; margin-right:10px; }
  .branches a:hover, .versions a:hover { text-decoration:underline; }
  .branches .pill, .versions .pill { margin-left:2px; }
  .top { display:flex; justify-content:space-between; align-items:center; gap:8px; }
  h2 { margin:0; font-size:17px; }
  p { margin:6px 0 0; }
  .badge { display:block; margin-top:10px; height:20px; }
  footer { margin-top:40px; font-size:.85rem; color:var(--zh-muted); }
  footer a { color:var(--zh-amber); }
  .skip-link { position:fixed; top:10px; inset-inline-start:10px; z-index:100; padding:10px 16px; border-radius:8px; background:var(--zh-amber); color:#15121A; font-weight:700; transform:translateY(-300%); }
  .skip-link:focus-visible { transform:none; text-decoration:none; }
  h1, h2 { text-wrap:balance; }
  p { text-wrap:pretty; }
  .card:focus-within { border-color:var(--zh-rose); }
  .pill { display:inline-block; padding:.1rem .6rem; border-radius:999px; font-size:.78rem; font-weight:700; color:#fff; vertical-align:middle; background:#1f6feb; }
  .pill.passed { background:#1a7f37; }
  .pill.failed { background:#cf222e; }
</style>
</head>
<body>
<a class="skip-link" href="#content">Skip to content</a>
<main id="content" tabindex="-1">
  <header class="brand">
    <a href="https://hassanragai.dev/"><img src="https://hassanragai.dev/uikit/brand/logo/ribbon-128.png" alt="" width="36" height="36">hassanragai.dev</a>
    <span>/ BuildReports</span>
    <nav class="cross-nav" aria-label="Sites"><a href="https://hassanragai.dev/BuildReports/" aria-current="page">Build reports</a><a href="https://hassanragai.dev/Documentations/">Documentations</a></nav>
  </header>
  <hr class="rule">
  <h1>Build reports</h1>
  <p class="muted">Test, coverage and SonarQube reports for each project.</p>
  <div class="grid">${cards || '<p class="muted">No projects registered yet.</p>'}</div>
  <footer>Source and CI runs: <a href="https://github.com/ZHEAISNSAABN">GitHub</a></footer>
</main>
</body>
</html>`;


    return degraded
        ? new Response( html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "300" } } )
        : new Response( html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "max-age=60" } } );
}


function esc( value ) {
    return String( value ).replace( /[&<>"']/g, c => ( { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } )[ c ] );
}
