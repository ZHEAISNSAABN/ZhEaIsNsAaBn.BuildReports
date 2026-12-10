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
//   hub:     docs:<branch>                                  e.g. docs:dev
//   package: docs:repo:<repo>:pkg:<slug>:<branch>          e.g. docs:repo:essentials:pkg:layerresponse:dev
//   package: docs:repo:<repo>:pkg:<slug>:prod:<version>    e.g. docs:repo:essentials:pkg:layerresponse:prod:0.9.0
//   legacy:  docs:pkg:<slug>:<branch> (pre-repo keys, read as fallback until the
//            package repo republishes with a repo input)
//   value = {"origin":"https://...pages.dev","branch":"Dev","commit":"...","status":"passed",
//            "updatedAt":"...","package":"LayerResponse","repo":"essentials","repoName":"ZhEaIsNsAaBn.Essentials"}
//
//   /Documentations/                            → hub Prod docs (fallback Dev)
//   /Documentations/dev|uat|prod/               → that hub branch
//   /Documentations/versions/                   → branches + versions index (this Worker)
//   /Documentations/<Repo>/                     → that repo's package index (this Worker)
//   /Documentations/<Repo>/<Package>/           → that package's Prod API docs (fallback Dev)
//   /Documentations/<Repo>/<Package>/dev|uat|prod/     → that package branch
//   /Documentations/<Repo>/<Package>/prod/<version>/   → that package Prod version
//   /Documentations/<Package>/...               → 301 to the repo-first URL (legacy flat URL)
//   /Documentations/<path>                      → hub Prod content (a guide page)
//
// A repo whose only package carries the repo's own slug (SlopThreshold) collapses:
// /Documentations/SlopThreshold/ serves the package directly, no doubled segment.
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

// The registry is read through a short-lived cache with a KV snapshot behind
// it, never a bare list per request: KV list has its own daily free-tier
// quota (1,000/day), and listing on every request exhausts it — after which
// list throws and an unguarded call takes the whole route down with a 1101
// (2026-12-10 outage). One list per isolate per TTL, the last good registry
// snapshotted into KV (reads have a far larger quota), stale served on any
// list failure, and direct key probes when no registry is available at all.
const SnapshotKey     = "meta:docs-registry-snapshot";
const RegistryTtlMs   = 60_000;
const RegistryRetryMs = 30_000;
const registryCaches  = new WeakMap();   // env.DOCS → { at, failedAt, registry }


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
            const entry = await safeGet( env, `${KeyPrefix}${seg}` );
            return proxyTo( entry, parts.slice( 1 ), `${Base}/${parts[ 0 ]}`, url, request, env );
        }

        // Repo first: /Documentations/<Repo>/<Package>/... The repo and package win
        // over a hub page of the same name (they never collide in practice: repos and
        // packages are PascalCase names, hub pages are lowercase guide slugs).
        const registry = await listRegistry( env );
        const { packages, repos } = registry;
        const repo = repos.get( seg );
        if ( repo ) {
            const collapsed = repo.packages.find( p => p.slug === seg );
            if ( collapsed ) {
                if ( ( parts[ 1 ] ?? "" ).toLowerCase() === seg ) {
                    return redirectTo( url, `${pkgHref( collapsed )}${parts.slice( 2 ).join( "/" )}` );
                }
                return servePackage( collapsed, parts.slice( 1 ), repoSegment( repo ), url, request );
            }
            const pkg = repo.packages.find( p => p.slug === ( parts[ 1 ] ?? "" ).toLowerCase() );
            if ( pkg ) { return servePackage( pkg, parts.slice( 2 ), `${repoSegment( repo )}/${pkg.name}`, url, request ); }
            if ( !parts[ 1 ] ) {
                if ( !url.pathname.endsWith( "/" ) ) { return redirectTo( url, `${Base}/${parts[ 0 ]}/` ); }
                return renderRepoIndex( repo );
            }
            return new Response( "Unknown docs", { status: 404 } );
        }

        // Legacy flat package URL: redirect to the repo-first canonical URL once the
        // package's repo is known; serve flat while only pre-repo keys exist.
        const legacyPkg = [ ...packages.values() ].find( p => p.slug === seg );
        if ( legacyPkg ) {
            if ( legacyPkg.repo ) { return redirectTo( url, `${pkgHref( legacyPkg )}${parts.slice( 1 ).join( "/" )}` ); }
            return servePackage( legacyPkg, parts.slice( 1 ), parts[ 0 ], url, request );
        }

        // No registry at all (list failed and no snapshot yet): probe the
        // package keys the URL names directly — reads still work when the
        // list quota is exhausted, so package URLs stay up.
        if ( registry.degraded ) {
            const direct = await servePackageDirect( env, parts, url, request );
            if ( direct ) { return direct; }
        }

        // Otherwise: a hub guide page under Prod.
        return proxyTo( await resolveHub( env ), parts, Base, url, request, env );
    }
};


// A registry read that never throws: one malformed KV value (get with
// "json" rejects on invalid JSON) must not take the whole docs route down.
async function safeGet( env, key ) {
    try { return await env.DOCS.get( key, "json" ); }
    catch { console.error( `Skipping unreadable registry entry: ${key}` ); return null; }
}


// Hub Prod, falling back to Dev.
async function resolveHub( env ) {
    for ( const key of [ `${KeyPrefix}prod`, `${KeyPrefix}dev` ] ) {
        const entry = await safeGet( env, key );
        if ( entry && isAllowedOrigin( entry.origin ) ) { return entry; }
    }
    return null;
}


function redirectTo( url, path ) {
    return Response.redirect( `${url.origin}${path}${url.search}`, 301 );
}


// The repo's public URL segment: its display name without the constant
// ZhEaIsNsAaBn. prefix (Essentials, not ZhEaIsNsAaBn.Essentials).
function repoSegment( repo ) {
    const name = String( repo.repoName || repo.repo || "" );
    return name.startsWith( "ZhEaIsNsAaBn." ) ? name.slice( "ZhEaIsNsAaBn.".length ) : name;
}


// A package's canonical public path. A package carrying its repo's own slug
// collapses to the repo segment; a pre-repo (legacy) package stays flat.
function pkgHref( pkg ) {
    if ( !pkg.repo ) { return `${Base}/${pkg.name}/`; }
    const seg = repoSegment( pkg );
    return pkg.slug === pkg.repo ? `${Base}/${seg}/` : `${Base}/${seg}/${pkg.name}/`;
}


// Serve one package site: bare = Prod (Dev fallback), /dev|uat|prod/ = that
// branch, /prod/<version>/ = that Prod version, anything else = content path.
function servePackage( pkg, restParts, displayPrefix, url, request ) {
    const next = ( restParts[ 0 ] ?? "" ).toLowerCase();
    if ( BranchNames.includes( next ) ) {
        const maybeVersion = restParts[ 1 ];
        if ( next === "prod" && maybeVersion !== undefined && VersionFormat.test( maybeVersion ) ) {
            const v = pkg.versions.find( x => x.version === maybeVersion );
            return proxyTo( v ? v.entry : null, restParts.slice( 2 ), `${Base}/${displayPrefix}/prod/${maybeVersion}`, url, request );
        }
        return proxyTo( pkg.branches[ next ] ?? null, restParts.slice( 1 ), `${Base}/${displayPrefix}/${restParts[ 0 ]}`, url, request );
    }
    return proxyTo( pkg.branches.prod ?? pkg.branches.dev ?? null, restParts, `${Base}/${displayPrefix}`, url, request );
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

    const { packages, repos } = await listRegistry( env );
    const live = pkg => pkg.branches.prod ?? pkg.branches.dev ?? pkg.branches.uat;
    const byName = ( a, b ) => String( a.name ).localeCompare( String( b.name ) );
    const sortedRepos = [ ...repos.values() ]
        .map( repo => ( { ...repo, packages: repo.packages.filter( live ).sort( byName ) } ) )
        .filter( repo => repo.packages.length > 0 )
        .sort( ( a, b ) => String( a.repoName ).localeCompare( String( b.repoName ) ) );
    const legacy = [ ...packages.values() ].filter( pkg => !pkg.repo && live( pkg ) ).sort( byName );
    if ( sortedRepos.length === 0 && legacy.length === 0 ) { return html; }

    const pkgEntry = ( pkg, tag ) => {
        const name = esc( pkg.name );
        const description = pkg.description ? `\n<p>${esc( pkg.description )}</p>` : "";
        const branchLinks = BranchNames
            .filter( b => pkg.branches[ b ] )
            .map( b => `<a href="${pkgHref( pkg )}${b}/">${b}</a>` )
            .join( " · " );
        return `<${tag}><a href="${pkgHref( pkg )}">${name}</a></${tag}>${description}\n<p>${branchLinks}</p>`;
    };
    const collapsed = repo => repo.packages.length === 1 && repo.packages[ 0 ].slug === repo.repo;

    let out = html;
    if ( hasPlaceholder ) {
        const repoEntries = sortedRepos.map( repo => collapsed( repo )
            ? pkgEntry( repo.packages[ 0 ], "h3" )
            : `<h3><a href="${Base}/${esc( repoSegment( repo ) )}/">${esc( repo.repoName )}</a></h3>\n` +
              repo.packages.map( pkg => pkgEntry( pkg, "h4" ) ).join( "\n" ) );
        const entries = [ ...repoEntries, ...legacy.map( pkg => pkgEntry( pkg, "h3" ) ) ].join( "\n" );
        out = out.replace( /(<div id="zh-packages">)[\s\S]*?(<\/div>)/, `$1\n${entries}\n$2` );
    }

    if ( navAnchor !== -1 ) {
        const close = out.indexOf( "</ul></nav>", navAnchor );
        if ( close !== -1 ) {
            const navSegment = out.slice( navAnchor, close );
            const links = [];
            for ( const repo of sortedRepos ) {
                if ( collapsed( repo ) ) { links.push( [ pkgHref( repo.packages[ 0 ] ), repo.packages[ 0 ].name ] ); }
                else {
                    links.push( [ `${Base}/${repoSegment( repo )}/`, repo.repoName ] );
                    for ( const pkg of repo.packages ) { links.push( [ pkgHref( pkg ), pkg.name ] ); }
                }
            }
            for ( const pkg of legacy ) { links.push( [ pkgHref( pkg ), pkg.name ] ); }
            const items = links
                .filter( ( [ href ] ) => !navSegment.includes( `href="${esc( href )}"` ) )
                .map( ( [ href, label ] ) => `<li><a href="${esc( href )}">${esc( label )}</a></li>` )
                .join( "" );
            if ( items ) { out = out.slice( 0, close ) + items + out.slice( close ); }
        }
    }
    return out;
}


// The whole DOCS registry: hub branch entries plus packages grouped by repo,
// each with branch entries, Prod versions, and the description (Prod's, else
// any branch's) the hub landing shows. Pre-repo keys (docs:pkg:*) read as
// repo-less packages until their repo republishes; a repo'd package shadows
// its legacy twin.
//
// Reads go through the isolate cache and the KV snapshot (see SnapshotKey):
// a fresh cache answers directly, a stale one refreshes with one list, and a
// failed list serves the stale registry — or the snapshot on a cold isolate —
// instead of throwing. `degraded` marks the last resort (no list, no
// snapshot): the registry is empty and package URLs fall back to direct key
// probes. A failed list is retried at most once per RegistryRetryMs.
async function listRegistry( env ) {
    const cache = registryCaches.get( env.DOCS );
    const now = Date.now();
    if ( cache && now - cache.at < RegistryTtlMs ) { return cache.registry; }
    if ( cache && cache.failedAt && now - cache.failedAt < RegistryRetryMs ) { return cache.registry; }

    try {
        const entries = await readRegistryEntries( env );
        const registry = buildRegistry( entries );
        registryCaches.set( env.DOCS, { at: now, failedAt: 0, registry } );
        await writeSnapshot( env, entries );
        return registry;
    } catch ( err ) {
        console.error( `Registry list failed, serving stale registry: ${err}` );
        if ( cache ) { cache.failedAt = now; return cache.registry; }
        const snapshot = await safeGet( env, SnapshotKey );
        const registry = snapshot && snapshot.entries && typeof snapshot.entries === "object"
            ? buildRegistry( Object.entries( snapshot.entries ) )
            : buildRegistry( [] );
        registry.degraded = !( snapshot && snapshot.entries );
        registryCaches.set( env.DOCS, { at: 0, failedAt: now, registry } );
        return registry;
    }
}


// One list pass over the registry keys with a guarded read per key. Throws
// only when the list itself fails; callers decide what stale means.
async function readRegistryEntries( env ) {
    const entries = [];
    let cursor;

    do {
        const page = await env.DOCS.list( { prefix: KeyPrefix, cursor } );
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
        if ( typeof env.DOCS.put !== "function" ) { return; }
        // Writes share the daily free-tier quota with the publisher's
        // registry writes, so only spend one when the registry changed:
        // an unchanged refresh costs one extra read, never a write.
        const fresh = Object.fromEntries( [ ...entries ].sort( ( a, b ) => a[ 0 ].localeCompare( b[ 0 ] ) ) );
        const existing = await safeGet( env, SnapshotKey );
        const stored = existing && existing.entries && typeof existing.entries === "object"
            ? Object.fromEntries( Object.entries( existing.entries ).sort( ( a, b ) => a[ 0 ].localeCompare( b[ 0 ] ) ) )
            : null;
        if ( stored && JSON.stringify( stored ) === JSON.stringify( fresh ) ) { return; }
        await env.DOCS.put( SnapshotKey, JSON.stringify( { at: Date.now(), entries: fresh } ) );
    } catch ( err ) {
        console.error( `Registry snapshot write failed: ${err}` );
    }
}


// Group raw [key, entry] pairs into the registry shape the routes consume.
function buildRegistry( entries ) {
    const hub = {};        // branch → entry
    const packages = new Map();   // "<repo>/<slug>" → { repo, repoName, slug, name, description, branches: {}, versions: [] }

    for ( const [ name, p ] of entries ) {
        const parsed = parseKey( name );
        if ( !parsed ) { continue; }
        if ( !p || !isAllowedOrigin( p.origin ) ) { continue; }
        if ( parsed.kind === "hub" ) { hub[ parsed.branch ] = p; }
        else {
            const repo = parsed.repo ?? "";
            const id = `${repo}/${parsed.slug}`;
            let pkg = packages.get( id );
            if ( !pkg ) { pkg = { repo, repoName: "", slug: parsed.slug, name: p.package ?? parsed.slug, description: "", branches: {}, versions: [] }; packages.set( id, pkg ); }
            if ( p.repoName ) { pkg.repoName = p.repoName; }
            if ( parsed.kind === "package" ) { pkg.branches[ parsed.branch ] = p; }
            else { pkg.versions.push( { version: parsed.version, entry: p } ); }
        }
    }

    const repoSlugs = new Set( [ ...packages.values() ].filter( p => p.repo ).map( p => p.slug ) );
    for ( const [ id, pkg ] of packages ) { if ( !pkg.repo && repoSlugs.has( pkg.slug ) ) { packages.delete( id ); } }

    const repos = new Map();   // repo slug → { repo, repoName, packages: [] }
    for ( const pkg of packages.values() ) {
        const described = [ pkg.branches.prod, pkg.branches.dev, pkg.branches.uat, ...pkg.versions.map( v => v.entry ) ]
            .find( e => e && e.description );
        pkg.description = described ? described.description : "";
        if ( !pkg.repoName ) { pkg.repoName = pkg.repo; }
        if ( pkg.repo ) {
            let repo = repos.get( pkg.repo );
            if ( !repo ) { repo = { repo: pkg.repo, repoName: pkg.repoName, packages: [] }; repos.set( pkg.repo, repo ); }
            if ( pkg.repoName && pkg.repoName !== pkg.repo ) { repo.repoName = pkg.repoName; }
            repo.packages.push( pkg );
        }
    }
    return { hub, packages, repos, degraded: false };
}


// Degraded-mode package serving: with no registry to resolve repo → package,
// probe the keys the URL itself names (repo-first, collapsed, legacy flat).
// Reads carry a far larger quota than list, so these keep working while the
// list quota is exhausted.
async function servePackageDirect( env, parts, url, request ) {
    const seg = parts[ 0 ].toLowerCase();
    const seg2 = ( parts[ 1 ] ?? "" ).toLowerCase();

    // Collapsed repo with the doubled segment: same redirect as the
    // registry path, once the collapsed package key proves the repo.
    if ( seg2 === seg ) {
        const pkg = await directPackage( env, seg, seg, parts.slice( 2 ) );
        if ( pkg ) { return redirectTo( url, `${Base}/${parts[ 0 ]}/${parts.slice( 2 ).join( "/" )}` ); }
    }

    const candidates = [];
    if ( seg2 && seg2 !== seg ) { candidates.push( { repo: seg, slug: seg2, rest: parts.slice( 2 ), prefix: `${parts[ 0 ]}/${parts[ 1 ]}` } ); }
    candidates.push( { repo: seg, slug: seg, rest: parts.slice( 1 ), prefix: parts[ 0 ] } );
    candidates.push( { repo: "", slug: seg, rest: parts.slice( 1 ), prefix: parts[ 0 ] } );

    for ( const c of candidates ) {
        const pkg = await directPackage( env, c.repo, c.slug, c.rest );
        if ( pkg ) { return servePackage( pkg, c.rest, c.prefix, url, request ); }
    }
    return null;
}


// One package assembled from direct key probes: its branch entries, plus the
// Prod version entry when the URL names one. Null when no branch key exists.
async function directPackage( env, repo, slug, rest ) {
    const base = repo ? `${KeyPrefix}repo:${repo}:pkg:${slug}` : `${KeyPrefix}pkg:${slug}`;
    const branches = {};
    for ( const b of BranchNames ) {
        const entry = await safeGet( env, `${base}:${b}` );
        if ( entry && isAllowedOrigin( entry.origin ) ) { branches[ b ] = entry; }
    }
    if ( Object.keys( branches ).length === 0 ) { return null; }

    const versions = [];
    const next = ( rest[ 0 ] ?? "" ).toLowerCase();
    if ( next === "prod" && rest[ 1 ] !== undefined && VersionFormat.test( rest[ 1 ] ) ) {
        const entry = await safeGet( env, `${base}:prod:${rest[ 1 ]}` );
        if ( entry && isAllowedOrigin( entry.origin ) ) { versions.push( { version: rest[ 1 ], entry } ); }
    }

    const any = branches.prod ?? branches.dev ?? branches.uat;
    return { repo, repoName: any.repoName ?? "", slug, name: any.package ?? slug, description: "", branches, versions };
}


function isAllowedOrigin( origin ) {
    try {
        const u = new URL( origin );
        return u.protocol === "https:" && u.hostname.endsWith( ".pages.dev" );
    } catch {
        return false;
    }
}


// "docs:<branch>" | "docs:repo:<repo>:pkg:<slug>:<branch>" |
// "docs:repo:<repo>:pkg:<slug>:prod:<version>" | legacy "docs:pkg:<slug>:..."
function parseKey( name ) {
    const parts = name.split( ":" );
    if ( parts[ 0 ] !== "docs" ) { return null; }
    if ( parts.length === 2 && BranchNames.includes( parts[ 1 ] ) ) { return { kind: "hub", branch: parts[ 1 ] }; }
    if ( parts.length === 6 && parts[ 1 ] === "repo" && parts[ 3 ] === "pkg" && BranchNames.includes( parts[ 5 ] ) ) { return { kind: "package", repo: parts[ 2 ], slug: parts[ 4 ], branch: parts[ 5 ] }; }
    if ( parts.length === 7 && parts[ 1 ] === "repo" && parts[ 3 ] === "pkg" && parts[ 5 ] === "prod" && VersionFormat.test( parts[ 6 ] ) ) { return { kind: "version", repo: parts[ 2 ], slug: parts[ 4 ], version: parts[ 6 ] }; }
    if ( parts.length === 4 && parts[ 1 ] === "pkg" && BranchNames.includes( parts[ 3 ] ) ) { return { kind: "package", repo: "", slug: parts[ 2 ], branch: parts[ 3 ] }; }
    if ( parts.length === 5 && parts[ 1 ] === "pkg" && parts[ 3 ] === "prod" && VersionFormat.test( parts[ 4 ] ) ) { return { kind: "version", repo: "", slug: parts[ 2 ], version: parts[ 4 ] }; }
    return null;
}


function packageCard( pkg ) {
    const prod = pkg.branches.prod ?? pkg.branches.dev;
    if ( !prod ) { return ""; }
    const name = esc( pkg.name );
    const href = pkgHref( pkg );
    const branchLinks = BranchNames
        .filter( b => pkg.branches[ b ] )
        .map( b => `<a href="${href}${b}/">${b} · <span class="pill ${esc( pkg.branches[ b ].status ?? "unknown" )}">${esc( pkg.branches[ b ].status ?? "unknown" )}</span></a>` )
        .join( " " );
    pkg.versions.sort( ( a, b ) => a.version.localeCompare( b.version, undefined, { numeric: true } ) );
    const versionLinks = pkg.versions
        .map( v => `<a href="${href}prod/${esc( v.version )}/">${esc( v.version )}</a>` )
        .join( " " );
    const reportsSlug = pkg.repo || pkg.slug;
    return `
      <div class="card">
        <a class="card-main" href="${href}">
          <div class="top"><h2>${name}</h2><span class="pill ${esc( prod.status ?? "unknown" )}">${esc( prod.status ?? "unknown" )}</span></div>
          <p>Prod · <code>${esc( String( prod.commit ?? "" ).slice( 0, 7 ) )}</code></p>
          <p class="muted">Updated ${prod.updatedAt ? esc( new Date( prod.updatedAt ).toUTCString() ) : "—"}</p>
        </a>
        <p class="branches"><a href="https://hassanragai.dev/BuildReports/${esc( reportsSlug )}/">Build reports</a></p>
        ${branchLinks ? `<p class="branches">${branchLinks}</p>` : ""}
        ${versionLinks ? `<p class="versions">Versions: ${versionLinks}</p>` : ""}
      </div>`;
}


function renderPage( { title, description, heading, intro, body, footer } ) {
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#FDF6EE">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#15121A">
<title>${esc( title )}</title>
<meta name="description" content="${esc( description )}">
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
</style>
</head>
<body>
<a class="skip-link" href="#content">Skip to content</a>
<main class="wrap" id="content" tabindex="-1">
  <header>
    <a href="https://hassanragai.dev/"><img src="https://hassanragai.dev/uikit/brand/logo/ribbon-128.png" alt="" width="48" height="48">hassanragai.dev</a>
    <span>/ Documentations</span>
    <nav class="cross-nav" aria-label="Sites"><a href="https://hassanragai.dev/BuildReports/">Build reports</a><a href="https://hassanragai.dev/Documentations/" aria-current="page">Documentations</a></nav>
  </header>
  <hr class="rule">
  <h1>${esc( heading )}</h1>
  <p class="muted">${intro}</p>
  ${body}
  <footer>${footer}</footer>
</main></body></html>`;

    return new Response( html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } } );
}


async function renderVersions( env ) {
    const { hub, packages, repos } = await listRegistry( env );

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

    const byName = ( a, b ) => String( a.name ).localeCompare( String( b.name ) );
    const sections = [];

    const hubCards = BranchNames
        .filter( b => hub[ b ] )
        .map( b => entryCard( `${Base}/${b}/`, `Hub · ${b}`, hub[ b ] ) )
        .join( "" );
    if ( hubCards ) { sections.push( `<h2>Hub</h2><div class="grid">${hubCards}</div>` ); }

    for ( const repo of [ ...repos.values() ].sort( ( a, b ) => String( a.repoName ).localeCompare( String( b.repoName ) ) ) ) {
        const cards = repo.packages.slice().sort( byName ).map( packageCard ).join( "" );
        if ( cards ) { sections.push( `<h2><a href="${Base}/${esc( repoSegment( repo ) )}/">${esc( repo.repoName )}</a></h2><div class="grid">${cards}</div>` ); }
    }

    const legacyCards = [ ...packages.values() ].filter( p => !p.repo ).sort( byName ).map( packageCard ).join( "" );
    if ( legacyCards ) { sections.push( `<h2>Packages</h2><div class="grid">${legacyCards}</div>` ); }

    return renderPage( {
        title: "Documentations — branches and versions",
        description: "Branches and Prod versions of the ZhEaIsNsAaBn documentation site.",
        heading: "Documentations",
        intro: "Branches and Prod versions of the documentation site. The hub holds the guides; each package's API docs are built and pushed by its own repo. The docs themselves live at the Prod branch unless you pick another below.",
        body: sections.length ? sections.join( "\n" ) : '<p class="muted">No docs registered yet.</p>',
        footer: 'Docs source: <a href="https://github.com/ZHEAISNSAABN/ZhEaIsNsAaBn.Documentations">ZhEaIsNsAaBn.Documentations</a>',
    } );
}


// One repo's package index: /Documentations/<Repo>/ lists the repo's packages
// with their branches and versions, from the registry.
function renderRepoIndex( repo ) {
    const cards = repo.packages
        .slice()
        .sort( ( a, b ) => String( a.name ).localeCompare( String( b.name ) ) )
        .map( pkg => {
            const card = packageCard( pkg );
            if ( !card || !pkg.description ) { return card; }
            return card.replace( '<p class="branches">', `<p>${esc( pkg.description )}</p>\n        <p class="branches">` );
        } )
        .join( "" );
    return renderPage( {
        title: `${repo.repoName} — documentation`,
        description: `Documentation for the packages in ${repo.repoName}.`,
        heading: repo.repoName,
        intro: `API documentation for the packages built by ${esc( repo.repoName )}. Each package's docs live at its Prod branch unless you pick another below.`,
        body: `<div class="grid">${cards || '<p class="muted">No docs registered yet.</p>'}</div>`,
        footer: `Source: <a href="https://github.com/ZHEAISNSAABN/${esc( repo.repoName )}">${esc( repo.repoName )}</a> · <a href="https://hassanragai.dev/BuildReports/${esc( repo.repo )}/">Build reports</a>`,
    } );
}


function esc( value ) {
    return String( value ?? "" ).replace( /[&<>"']/g, c => ( { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } )[ c ] );
}
