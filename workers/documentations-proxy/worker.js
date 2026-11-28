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

const LOGO_DATA_URI = "data:image/png;base64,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";

export default {
    async fetch( request, env ) {
        const url = new URL( request.url );

        if ( url.pathname !== Base && !url.pathname.startsWith( Base + "/" ) ) { return new Response( "Not found", { status: 404 } ); }

        const rest = url.pathname.slice( Base.length );            // "", "/", "/dev", "/LayerResponse", "/LayerResponse/prod/0.9.0/api"
        if ( rest === "" ) { return Response.redirect( `${url.origin}${Base}/`, 301 ); }
        if ( rest === "/versions" || rest === "/versions/" ) { return renderVersions( env ); }
        if ( rest === "/" ) { return proxyTo( await resolveHub( env ), [], Base, url, request ); }

        const parts = rest.split( "/" ).slice( 1 );               // ["dev", ...] | ["LayerResponse", "prod", "0.9.0", ...] | ["getting-started", ...]
        const seg = parts[ 0 ].toLowerCase();

        // A branch first = a hub branch (the hub has no version snapshots).
        if ( seg === "dev" || seg === "uat" || seg === "prod" ) {
            const entry = await env.DOCS.get( `${KeyPrefix}${seg}`, "json" );
            return proxyTo( entry, parts.slice( 1 ), `${Base}/${parts[ 0 ]}`, url, request );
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
        return proxyTo( await resolveHub( env ), parts, Base, url, request );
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
async function proxyTo( entry, contentParts, publicPrefix, url, request ) {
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
    return upstream;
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
    const hub = {};        // branch → entry
    const packages = new Map();   // slug → { name, branches: {}, versions: [] }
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
                if ( !pkg ) { pkg = { slug: parsed.slug, name: p.package ?? parsed.slug, branches: {}, versions: [] }; packages.set( parsed.slug, pkg ); }
                if ( parsed.kind === "package" ) { pkg.branches[ parsed.branch ] = p; }
                else { pkg.versions.push( { version: parsed.version, entry: p } ); }
            }
        }
        cursor = page.list_complete ? undefined : page.cursor;
    } while ( cursor );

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
        ${branchLinks ? `<p class="branches">${branchLinks}</p>` : ""}
        ${versionLinks ? `<p class="versions">Versions: ${versionLinks}</p>` : ""}
      </div>`;
        } ).join( "" );

    const cards = hubCards + packageCards;

    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Documentations — branches and versions</title>
<link rel="icon" href="${LOGO_DATA_URI}">
<style>
  :root { color-scheme: light dark;
    --ink:#1a1512; --muted:#7a6a5f; --line:#e8ddd2; --card:#fffaf5; --rose:#e11d48; --amber:#d97706;
    --bg:#fdf6ee; --logo-h:48px; --radius:12px; }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#f5ece3; --muted:#b8a894; --line:#3d2f26; --card:#2a1d15; --rose:#fb7185; --amber:#fbbf24; --bg:#1d130c; }
  }
  body { margin:0; font-family:ui-sans-serif,system-ui,sans-serif; color:var(--ink); background:var(--bg); }
  .wrap { max-width:880px; margin:0 auto; padding:0 20px 60px; }
  header { display:flex; align-items:center; gap:12px; padding:18px 0 12px; }
  header img { height:var(--logo-h); width:auto; }
  header a { color:var(--ink); text-decoration:none; font-weight:700; }
  header span { color:var(--muted); }
  .rule { border:0; border-top:1px solid var(--line); margin:0; }
  h1 { font-size:1.9rem; margin:18px 0 6px; }
  h2 { font-size:1.05rem; margin:0; }
  .muted { color:var(--muted); font-size:.9rem; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:14px; margin-top:22px; }
  .card { display:block; padding:18px; background:var(--card); border:1px solid var(--line); border-radius:12px;
          color:inherit; text-decoration:none; transition:border-color .15s; }
  .card:hover { border-color:var(--rose); }
  .card-main { display:block; color:inherit; text-decoration:none; }
  .top { display:flex; justify-content:space-between; align-items:center; gap:8px; }
  .pill { font-size:.72rem; font-weight:600; padding:2px 8px; border-radius:999px; text-transform:uppercase;
          background:var(--line); color:var(--ink); }
  .pill.passed { background:#dcfce7; color:#14532d; }
  .pill.failed { background:#fee2e2; color:#7f1d1d; }
  .branches, .versions { font-size:.85rem; border-top:1px solid var(--line); padding-top:8px; }
  .branches a, .versions a { color:var(--amber); text-decoration:none; margin-right:10px; }
  .branches a:hover, .versions a:hover { text-decoration:underline; }
  .branches .pill, .versions .pill { margin-left:2px; }
  code { font-size:.85em; }
  footer { margin-top:32px; font-size:.85rem; color:var(--muted); }
  footer a { color:var(--amber); }
</style></head>
<body><div class="wrap">
  <header>
    <img src="${LOGO_DATA_URI}" alt="">
    <a href="https://hassanragai.dev/">hassanragai.dev</a>
    <span>/ Documentations</span>
  </header>
  <hr class="rule">
  <h1>Documentations</h1>
  <p class="muted">Branches and Prod versions of the documentation site. The hub holds the guides; each package's API docs are built and pushed by its own repo. The docs themselves live at the Prod branch unless you pick another below.</p>
  <div class="grid">${cards || '<p class="muted">No docs registered yet.</p>'}</div>
  <footer>Docs source: <a href="https://github.com/ZHEAISNSAABN/ZhEaIsNsAaBn.Documentations">ZhEaIsNsAaBn.Documentations</a></footer>
</div></body></html>`;

    return new Response( html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } } );
}


function esc( value ) {
    return String( value ?? "" ).replace( /[&<>"']/g, c => ( { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } )[ c ] );
}
