// Cloudflare Worker — hassanragai.dev/Documentations*
//
// Route:   hassanragai.dev/Documentations*
// Binding: KV namespace "DOCS"
//
// The docs site is a hub (guides + landing, from ZhEaIsNsAaBn.Documentations) plus one
// API-docs site per package, built and pushed by the package repo itself — the same
// shape as BuildReports: each repo publishes its own data, the shell only routes.
// Neither repo knows the other's Pages site; the Worker learns every deployment from
// the DOCS KV registry:
//
//   hub:     docs:<branch>                       e.g. docs:dev
//   package: docs:pkg:<slug>:<branch>            e.g. docs:pkg:layerresponse:dev
//   package: docs:pkg:<slug>:prod:<version>      e.g. docs:pkg:layerresponse:prod:0.9.0
//   value = {"origin":"https://...pages.dev","branch":"Dev","commit":"...","status":"passed",
//            "updatedAt":"...","package":"LayerResponse"}
//
//   /Documentations/                            → hub Prod docs (fallback Dev)
//   /Documentations/dev|uat|prod/               → that hub branch
//   /Documentations/versions/                   → branches + versions index (this Worker)
//   /Documentations/<Package>/                  → that package's Prod API docs (fallback Dev)
//   /Documentations/<Package>/dev|uat|prod/     → that package branch
//   /Documentations/<Package>/prod/<version>/   → that package Prod version
//   /Documentations/<path>                      → hub Prod content (a guide page)
//
// The hub landing's Packages list is generated here from the registry: the hub
// index carries a <div id="zh-packages"> placeholder and this Worker fills it
// (and appends the package links to the hub sidebar nav) on every hub page
// serve, so a package appears the moment its repo registers - no hub rebuild.
// Package entries may carry a "description" (written by the package repo's
// publish-docs run); without one the entry shows name, branches and status.
//
// Package URLs use the short name — the package id without the ZhEaIsNsAaBn. prefix
// (LayerResponse, not ZhEaIsNsAaBn.LayerResponse). The prefix is constant noise: the
// site is already his namespace, and the full package id still shows on the package's
// own pages and in NuGet. Matching is case-insensitive, so /layerresponse/ works too.
// The hub has no version snapshots — versions live on the package sites, where the
// package release that triggered them is known.

const Base          = "/Documentations";
const KeyPrefix     = "docs:";
const BranchNames   = [ "dev", "uat", "prod" ];
const VersionFormat = /^\d+\.\d+(?:\.\d+)?$/;   // package versions: 0.9.0


export default {
    async fetch( request, env ) {
        const url = new URL( request.url );

        if ( url.pathname !== Base && !url.pathname.startsWith( Base + "/" ) ) { return new Response( "Not found", { status: 404 } ); }

        const rest = url.pathname.slice( Base.length );            // "", "/", "/dev", "/LayerResponse", "/LayerResponse/prod/0.9.0/api"
        if ( rest === "" ) { return Response.redirect( `${url.origin}${Base}/`, 301 ); }
        if ( rest === "/versions" || rest === "/versions/" ) { return renderVersions( env ); }
        if ( rest === "/" ) { return proxyTo( await resolveHub( env ), [], Base, url, request, env ); }

        const parts = rest.split( "/" ).slice( 1 );               // ["dev", ...] | ["LayerResponse", "prod", "0.9.0", ...] | ["getting-started", ...]
        const seg = parts[ 0 ].toLowerCase();

        // A branch first = a hub branch (the hub has no version snapshots).
        if ( seg === "dev" || seg === "uat" || seg === "prod" ) {
            const entry = await env.DOCS.get( `${KeyPrefix}${seg}`, "json" );
            return proxyTo( entry, parts.slice( 1 ), `${Base}/${parts[ 0 ]}`, url, request, env );
        }

        // A package short name first = that package's site. The package wins over a hub
        // page of the same name (they never collide in practice: packages are PascalCase
        // names, hub pages are lowercase guide slugs).
        const pkg = await resolvePackage( env, seg );
        if ( pkg ) {
            const next = ( parts[ 1 ] ?? "" ).toLowerCase();
            if ( next === "dev" || next === "uat" || next === "prod" ) {
                const maybeVersion = parts[ 2 ];
                if ( next === "prod" && maybeVersion !== undefined && VersionFormat.test( maybeVersion ) ) {
                    const entry = await env.DOCS.get( `${KeyPrefix}pkg:${seg}:prod:${maybeVersion}`, "json" );
                    return proxyTo( entry, parts.slice( 3 ), `${Base}/${parts[ 0 ]}/prod/${maybeVersion}`, url, request );
                }
                const entry = await env.DOCS.get( `${KeyPrefix}pkg:${seg}:${next}`, "json" );
                return proxyTo( entry, parts.slice( 2 ), `${Base}/${parts[ 0 ]}/${parts[ 1 ]}`, url, request );
            }
            return proxyTo( pkg, parts.slice( 1 ), `${Base}/${parts[ 0 ]}`, url, request );
        }

        // Otherwise: a hub guide page under Prod.
        return proxyTo( await resolveHub( env ), parts, Base, url, request, env );
    }
};


// Hub Prod, falling back to Dev.
async function resolveHub( env ) {
    for ( const key of [ `${KeyPrefix}prod`, `${KeyPrefix}dev` ] ) {
        const entry = await env.DOCS.get( key, "json" );
        if ( entry && isAllowedOrigin( entry.origin ) ) { return entry; }
    }
    return null;
}


// A package's Prod entry, falling back to Dev.
async function resolvePackage( env, slug ) {
    for ( const key of [ `${KeyPrefix}pkg:${slug}:prod`, `${KeyPrefix}pkg:${slug}:dev` ] ) {
        const entry = await env.DOCS.get( key, "json" );
        if ( entry && isAllowedOrigin( entry.origin ) ) { return entry; }
    }
    return null;
}


// Proxy a resolved entry. A branch/package root without a trailing slash gets one,
// so relative links resolve; Pages' own redirects stay inside the public prefix.
// env is passed only for hub pages: their HTML gets the registry-generated
// Packages list and sidebar links injected before serving.
async function proxyTo( entry, contentParts, publicPrefix, url, request, env ) {
    if ( !entry || !isAllowedOrigin( entry.origin ) ) { return new Response( "Unknown docs", { status: 404 } ); }
    if ( contentParts.length === 0 && !url.pathname.endsWith( "/" ) ) {
        return Response.redirect( `${url.origin}${publicPrefix}/${url.search}`, 301 );
    }
    const target = new URL( "/" + contentParts.join( "/" ) + url.search, entry.origin );
    const upstream = await fetch( target.toString(), { method: request.method, headers: request.headers, redirect: "manual" } );
    const location = upstream.headers.get( "Location" );
    if ( location && location.startsWith( "/" ) ) {
        const headers = new Headers( upstream.headers );
        headers.set( "Location", `${publicPrefix}${location}` );
        return new Response( upstream.body, { status: upstream.status, headers } );
    }
    if ( env && upstream.status === 200 && ( upstream.headers.get( "Content-Type" ) ?? "" ).includes( "text/html" ) ) {
        const html = await upstream.text();
        const injected = await injectHubPackages( html, env );
        if ( injected !== html ) {
            const headers = new Headers( upstream.headers );
            headers.delete( "Content-Length" );
            return new Response( injected, { status: upstream.status, headers } );
        }
        return new Response( html, { status: upstream.status, headers: upstream.headers } );
    }
    return upstream;
}


// Fill the hub landing's #zh-packages placeholder and append package links to
// the hub sidebar nav, both from the registry. String surgery on two exact
// anchors the hub build emits: <div id="zh-packages">...</div> and the
// sidebar nav's closing </ul></nav>. Missing anchors = unchanged HTML.
async function injectHubPackages( html, env ) {
    const hasPlaceholder = html.includes( 'id="zh-packages"' );
    const navAnchor = html.indexOf( 'aria-label="Documentation"' );
    if ( !hasPlaceholder && navAnchor === -1 ) { return html; }

    const { packages } = await listRegistry( env );
    const sorted = [ ...packages.values() ]
        .filter( pkg => pkg.branches.prod ?? pkg.branches.dev ?? pkg.branches.uat )
        .sort( ( a, b ) => String( a.name ).localeCompare( String( b.name ) ) );
    if ( sorted.length === 0 ) { return html; }

    let out = html;
    if ( hasPlaceholder ) {
        const entries = sorted.map( pkg => {
            const name = esc( pkg.name );
            const description = pkg.description ? `\n<p>${esc( pkg.description )}</p>` : "";
            const branchLinks = BranchNames
                .filter( b => pkg.branches[ b ] )
                .map( b => `<a href="${Base}/${name}/${b}/">${b}</a>` )
                .join( " · " );
            return `<h3><a href="${Base}/${name}/">${name}</a></h3>${description}\n<p>${branchLinks}</p>`;
        } ).join( "\n" );
        out = out.replace( /(<div id="zh-packages">)[\s\S]*?(<\/div>)/, `$1\n${entries}\n$2` );
    }

    if ( navAnchor !== -1 ) {
        const close = out.indexOf( "</ul></nav>", navAnchor );
        if ( close !== -1 ) {
            const navSegment = out.slice( navAnchor, close );
            const items = sorted
                .filter( pkg => !navSegment.includes( `href="${Base}/${esc( pkg.name )}/"` ) )
                .map( pkg => `<li><a href="${Base}/${esc( pkg.name )}/">${esc( pkg.name )}</a></li>` )
                .join( "" );
            if ( items ) { out = out.slice( 0, close ) + items + out.slice( close ); }
        }
    }
    return out;
}


// The whole DOCS registry: hub branch entries plus packages by slug, each
// with branch entries, Prod versions, and the description (Prod's, else any
// branch's) the hub landing shows.
async function listRegistry( env ) {
    const hub = {};        // branch → entry
    const packages = new Map();   // slug → { slug, name, description, branches: {}, versions: [] }
    let cursor;

    do {
        const page = await env.DOCS.list( { prefix: KeyPrefix, cursor } );
        for ( const key of page.keys ) {
            const parsed = parseKey( key.name );
            if ( !parsed ) { continue; }
            const p = await env.DOCS.get( key.name, "json" );
            if ( !p || !isAllowedOrigin( p.origin ) ) { continue; }
            if ( parsed.kind === "hub" ) { hub[ parsed.branch ] = p; }
            else {
                let pkg = packages.get( parsed.slug );
                if ( !pkg ) { pkg = { slug: parsed.slug, name: p.package ?? parsed.slug, description: "", branches: {}, versions: [] }; packages.set( parsed.slug, pkg ); }
                if ( parsed.kind === "package" ) { pkg.branches[ parsed.branch ] = p; }
                else { pkg.versions.push( { version: parsed.version, entry: p } ); }
            }
        }
        cursor = page.list_complete ? undefined : page.cursor;
    } while ( cursor );

    for ( const pkg of packages.values() ) {
        const described = [ pkg.branches.prod, pkg.branches.dev, pkg.branches.uat, ...pkg.versions.map( v => v.entry ) ]
            .find( e => e && e.description );
        pkg.description = described ? described.description : "";
    }
    return { hub, packages };
}


function isAllowedOrigin( origin ) {
    try {
        const u = new URL( origin );
        return u.protocol === "https:" && u.hostname.endsWith( ".pages.dev" );
    } catch {
        return false;
    }
}


// "docs:<branch>" | "docs:pkg:<slug>:<branch>" | "docs:pkg:<slug>:prod:<version>"
function parseKey( name ) {
    const parts = name.split( ":" );
    if ( parts[ 0 ] !== "docs" ) { return null; }
    if ( parts.length === 2 && BranchNames.includes( parts[ 1 ] ) ) { return { kind: "hub", branch: parts[ 1 ] }; }
    if ( parts.length === 4 && parts[ 1 ] === "pkg" && BranchNames.includes( parts[ 3 ] ) ) { return { kind: "package", slug: parts[ 2 ], branch: parts[ 3 ] }; }
    if ( parts.length === 5 && parts[ 1 ] === "pkg" && parts[ 3 ] === "prod" && VersionFormat.test( parts[ 4 ] ) ) { return { kind: "version", slug: parts[ 2 ], version: parts[ 4 ] }; }
    return null;
}


async function renderVersions( env ) {
    const { hub, packages } = await listRegistry( env );

    const entryCard = ( href, title, entry ) => {
        const status = esc( entry.status ?? "unknown" );
        const updated = entry.updatedAt ? esc( new Date( entry.updatedAt ).toUTCString() ) : "—";
        return `
      <a class="card" href="${href}">
        <div class="top"><h2>${esc( title )}</h2><span class="pill ${status}">${status}</span></div>
        <p><code>${esc( String( entry.commit ?? "" ).slice( 0, 7 ) )}</code></p>
        <p class="muted">Updated ${updated}</p>
      </a>`;
    };

    const hubCards = BranchNames
        .filter( b => hub[ b ] )
        .map( b => entryCard( `${Base}/${b}/`, `Hub · ${b}`, hub[ b ] ) )
        .join( "" );

    const packageCards = [ ...packages.values() ]
        .sort( ( a, b ) => String( a.name ).localeCompare( String( b.name ) ) )
        .map( pkg => {
            const prod = pkg.branches.prod ?? pkg.branches.dev;
            if ( !prod ) { return ""; }
            const name = esc( pkg.name );
            const branchLinks = BranchNames
                .filter( b => pkg.branches[ b ] )
                .map( b => `<a href="${Base}/${name}/${b}/">${b} · <span class="pill ${esc( pkg.branches[ b ].status ?? "unknown" )}">${esc( pkg.branches[ b ].status ?? "unknown" )}</span></a>` )
                .join( " " );
            pkg.versions.sort( ( a, b ) => a.version.localeCompare( b.version, undefined, { numeric: true } ) );
            const versionLinks = pkg.versions
                .map( v => `<a href="${Base}/${name}/prod/${esc( v.version )}/">${esc( v.version )}</a>` )
                .join( " " );
            return `
      <div class="card">
        <a class="card-main" href="${Base}/${name}/">
          <div class="top"><h2>${name}</h2><span class="pill ${esc( prod.status ?? "unknown" )}">${esc( prod.status ?? "unknown" )}</span></div>
          <p>Prod · <code>${esc( String( prod.commit ?? "" ).slice( 0, 7 ) )}</code></p>
          <p class="muted">Updated ${prod.updatedAt ? esc( new Date( prod.updatedAt ).toUTCString() ) : "—"}</p>
        </a>
        <p class="branches"><a href="https://hassanragai.dev/BuildReports/${esc( String( pkg.slug ?? name ).toLowerCase() )}/">Build reports</a></p>
        ${branchLinks ? `<p class="branches">${branchLinks}</p>` : ""}
        ${versionLinks ? `<p class="versions">Versions: ${versionLinks}</p>` : ""}
      </div>`;
        } ).join( "" );

    const cards = hubCards + packageCards;

    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#FDF6EE">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#15121A">
<title>Documentations — branches and versions</title>
<meta name="description" content="Branches and Prod versions of the ZhEaIsNsAaBn documentation site.">
<link rel="icon" href="https://hassanragai.dev/uikit/brand/logo/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="https://hassanragai.dev/uikit/brand/logo/ribbon-tile-32.png">
<link rel="apple-touch-icon" href="https://hassanragai.dev/uikit/brand/logo/ribbon-tile-180.png">
<link rel="stylesheet" href="https://hassanragai.dev/uikit/themes/sunset-auto.css">
<style>
  body { margin:0; font-family:ui-sans-serif,system-ui,sans-serif; }
  .wrap { max-width:880px; margin:0 auto; padding:0 20px 60px; }
  header { display:flex; align-items:center; gap:12px; padding:18px 0 12px; }
  header img { height:48px; width:auto; border-radius:10px; }
  header a { color:var(--zh-text); text-decoration:none; font-weight:700; display:inline-flex; align-items:center; gap:12px; }
  header span { color:var(--zh-muted); }
  nav.cross-nav { margin-inline-start:auto; display:inline-flex; border:1px solid var(--zh-line); border-radius:999px; overflow:hidden; }
  nav.cross-nav a { padding:5px 14px; font-weight:600; font-size:.9rem; color:var(--zh-muted); }
  nav.cross-nav a:hover { color:var(--zh-text); background:var(--zh-surface-muted); }
  nav.cross-nav a[aria-current="page"] { color:var(--zh-amber); background:color-mix(in srgb, var(--zh-amber) 16%, transparent); }
  .rule { border:0; border-top:1px solid var(--zh-line); margin:0; }
  h1 { font-size:1.9rem; margin:18px 0 6px; }
  h2 { font-size:1.05rem; margin:0; }
  .muted { color:var(--zh-muted); font-size:.9rem; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:14px; margin-top:22px; }
  .card { display:block; padding:18px; background:var(--zh-surface); border:1px solid var(--zh-line); border-radius:12px; color:inherit; text-decoration:none; transition:border-color .15s; }
  .card:hover { border-color:var(--zh-rose); }
  .card-main { display:block; color:inherit; text-decoration:none; }
  .top { display:flex; justify-content:space-between; align-items:center; gap:8px; }
  .branches, .versions { font-size:.85rem; border-top:1px solid var(--zh-line); padding-top:8px; }
  .branches a, .versions a { color:var(--zh-amber); text-decoration:none; margin-right:10px; }
  .branches a:hover, .versions a:hover { text-decoration:underline; }
  .branches .pill, .versions .pill { margin-left:2px; }
  code { font-size:.85em; }
  footer { margin-top:32px; font-size:.85rem; color:var(--zh-muted); }
  footer a { color:var(--zh-amber); }
  .skip-link { position:fixed; top:10px; inset-inline-start:10px; z-index:100; padding:10px 16px; border-radius:8px; background:var(--zh-amber); color:#15121A; font-weight:700; transform:translateY(-300%); }
  .skip-link:focus-visible { transform:none; text-decoration:none; }
  h1, h2 { text-wrap:balance; }
  p { text-wrap:pretty; }
  .card:focus-within { border-color:var(--zh-rose); }
  .pill { display:inline-block; padding:.1rem .6rem; border-radius:999px; font-size:.78rem; font-weight:700; color:#fff; vertical-align:middle; background:#1f6feb; }
  .pill.passed { background:#1a7f37; }
  .pill.failed { background:#cf222e; }
</style></head>
<body>
<a class="skip-link" href="#content">Skip to content</a>
<main class="wrap" id="content" tabindex="-1">
  <header>
    <a href="https://hassanragai.dev/"><img src="https://hassanragai.dev/uikit/brand/logo/ribbon-128.png" alt="" width="48" height="48">hassanragai.dev</a>
    <span>/ Documentations</span>
    <nav class="cross-nav" aria-label="Sites"><a href="https://hassanragai.dev/BuildReports/">Build reports</a><a href="https://hassanragai.dev/Documentations/" aria-current="page">Documentations</a></nav>
  </header>
  <hr class="rule">
  <h1>Documentations</h1>
  <p class="muted">Branches and Prod versions of the documentation site. The hub holds the guides; each package's API docs are built and pushed by its own repo. The docs themselves live at the Prod branch unless you pick another below.</p>
  <div class="grid">${cards || '<p class="muted">No docs registered yet.</p>'}</div>
  <footer>Docs source: <a href="https://github.com/ZHEAISNSAABN/ZhEaIsNsAaBn.Documentations">ZhEaIsNsAaBn.Documentations</a></footer>
</main></body></html>`;

    return new Response( html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } } );
}


function esc( value ) {
    return String( value ?? "" ).replace( /[&<>"']/g, c => ( { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } )[ c ] );
}
