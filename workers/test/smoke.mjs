import { test } from "node:test";
import assert from "node:assert/strict";
import reportsWorker from "../build-report-proxy/worker.js";
import docsWorker from "../documentations-proxy/worker.js";

// In-memory KV mock: get(key, "json") + list({ prefix }) + put(key, value).
// failList simulates the exhausted daily list quota: real KV list rejects
// while plain reads keep working (2026-12-10 outage).
function kv( entries, { failList = false } = {} ) {
    const map = new Map( Object.entries( entries ) );
    const mock = {
        listCalls: 0,
        puts: [],
        async get( key, type ) {
            const v = map.get( key );
            if ( v === undefined ) { return null; }
            if ( type !== "json" ) { return v; }
            // Real KV rejects on invalid JSON; string values are raw stored text.
            return typeof v === "string" ? JSON.parse( v ) : JSON.parse( JSON.stringify( v ) );
        },
        async put( key, value ) {
            mock.puts.push( key );
            map.set( key, value );
        },
        async list( { prefix } = {} ) {
            mock.listCalls++;
            if ( failList ) { throw new Error( "KV list failed: your account has reached the free usage limit for this operation for today [code: 10048]" ); }
            const keys = [ ...map.keys() ].filter( k => k.startsWith( prefix ) ).map( name => ( { name } ) );
            return { keys, list_complete: true, cursor: undefined };
        },
    };
    return mock;
}

// Upstream stub: records the target URL, answers 200. Hub origins answer the
// hub landing HTML (sidebar nav + #zh-packages placeholder) so the Worker's
// registry injection is exercised; everything else answers plain text.
const hubHtml = `<!doctype html><html><body>
<nav class="sidebar" aria-label="Documentation"><ul><li><a href="index.html" class="active" aria-current="page">Home</a></li></ul></nav>
<article><h2>Packages</h2>
<div id="zh-packages">
<p>See <a href="/Documentations/versions/">all documentations</a>.</p>
</div>
</article></body></html>`;
let lastUpstream = null;
globalThis.fetch = async ( url ) => {
    lastUpstream = String( url );
    if ( lastUpstream.includes( "zheaisnsaabn-docs.pages.dev" ) ) {
        return new Response( hubHtml, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } } );
    }
    return new Response( `upstream:${url}`, { status: 200, headers: { "Content-Type": "text/plain" } } );
};
const req = ( path ) => new Request( `https://hassanragai.dev${path}` );

const reportsEnv = {
    REPORTS: kv( {
        "project:essentials:prod": { name: "ZhEaIsNsAaBn.Essentials", slug: "essentials", origin: "https://prod.zheaisnsaabn-reports-essentials.pages.dev", branch: "Prod", commit: "aaaaaaa1111111", status: "passed", updatedAt: "2026-11-28T03:00:00Z" },
        "project:essentials:dev": { name: "ZhEaIsNsAaBn.Essentials", slug: "essentials", origin: "https://zheaisnsaabn-reports-essentials.pages.dev", branch: "Dev", commit: "bbbbbbb2222222", status: "failed", updatedAt: "2026-11-28T04:00:00Z" },
        "project:essentials:prod:0.9.0": { name: "ZhEaIsNsAaBn.Essentials", slug: "essentials", origin: "https://v0-9-0.zheaisnsaabn-reports-essentials.pages.dev", branch: "Prod", commit: "aaaaaaa1111111", status: "passed", updatedAt: "2026-11-28T03:00:00Z" },
        // Legacy bare key (pre-branch CI) — reads as the Dev entry.
        "project:library": { name: "ZhEaIsNsAaBn.Libraries", slug: "library", origin: "https://zheaisnsaabn-reports.pages.dev", branch: "Dev", commit: "ccccccc3333333", status: "passed", updatedAt: "2026-11-25T18:14:45Z" },
    } ),
};

const docsEnv = {
    DOCS: kv( {
        // Hub (guides + landing, from ZhEaIsNsAaBn.Documentations)
        "docs:prod": { origin: "https://prod.zheaisnsaabn-docs.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z" },
        "docs:dev": { origin: "https://zheaisnsaabn-docs.pages.dev", branch: "Dev", commit: "eeeeeee5555555", status: "passed", updatedAt: "2026-11-28T04:00:00Z" },
        // One package site under its repo (built and pushed by the package repo itself)
        "docs:repo:essentials:pkg:layerresponse:prod": { origin: "https://prod.zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z", package: "LayerResponse", repo: "essentials", repoName: "ZhEaIsNsAaBn.Essentials" },
        "docs:repo:essentials:pkg:layerresponse:dev": { origin: "https://zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Dev", commit: "eeeeeee5555555", status: "passed", updatedAt: "2026-11-28T04:00:00Z", package: "LayerResponse", repo: "essentials", repoName: "ZhEaIsNsAaBn.Essentials" },
        "docs:repo:essentials:pkg:layerresponse:prod:0.9.0": { origin: "https://v-layerresponse-0-9-0.zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z", package: "LayerResponse", repo: "essentials", repoName: "ZhEaIsNsAaBn.Essentials" },
        // A repo whose only package carries the repo slug (collapses), Dev-only,
        // with the description the hub landing shows
        "docs:repo:slopthreshold:pkg:slopthreshold:dev": { origin: "https://zheaisnsaabn-docs-slopthreshold.pages.dev", branch: "Dev", commit: "fffffff6666666", status: "passed", updatedAt: "2026-12-03T08:00:00Z", package: "SlopThreshold", repo: "slopthreshold", repoName: "ZhEaIsNsAaBn.SlopThreshold", description: "The threshold slop doesn't cross: a 260-rule style guide." },
    } ),
};

test( "reports index lists projects, branches and Prod versions", async () => {
    const res = await reportsWorker.fetch( req( "/BuildReports/" ), reportsEnv );
    assert.equal( res.status, 200 );
    const html = await res.text();
    assert.match( html, /ZhEaIsNsAaBn\.Essentials/ );
    assert.match( html, /prod\/0\.9\.0/ );
    assert.match( html, /ZhEaIsNsAaBn\.Libraries/ );
} );

test( "reports bare slug maps to Prod", async () => {
    await reportsWorker.fetch( req( "/BuildReports/essentials/" ), reportsEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-reports-essentials.pages.dev/" );
} );

test( "reports /dev/ maps to the Dev entry", async () => {
    await reportsWorker.fetch( req( "/BuildReports/essentials/dev/" ), reportsEnv );
    assert.equal( lastUpstream, "https://zheaisnsaabn-reports-essentials.pages.dev/" );
} );

test( "reports /prod/<version>/ maps to the version entry with the content path", async () => {
    await reportsWorker.fetch( req( "/BuildReports/essentials/prod/0.9.0/coverage/" ), reportsEnv );
    assert.equal( lastUpstream, "https://v0-9-0.zheaisnsaabn-reports-essentials.pages.dev/coverage/" );
} );

test( "reports bare slug falls back to Dev, then the legacy key", async () => {
    await reportsWorker.fetch( req( "/BuildReports/library/" ), reportsEnv );
    assert.equal( lastUpstream, "https://zheaisnsaabn-reports.pages.dev/" );
} );

test( "reports unknown slug and bad slug are 404", async () => {
    assert.equal( ( await reportsWorker.fetch( req( "/BuildReports/nope/" ), reportsEnv ) ).status, 404 );
    assert.equal( ( await reportsWorker.fetch( req( "/BuildReports/Bad_Slug!/" ), reportsEnv ) ).status, 404 );
} );

test( "reports branch root without a slash redirects to the slashed branch root", async () => {
    const res = await reportsWorker.fetch( req( "/BuildReports/essentials/dev" ), reportsEnv );
    assert.equal( res.status, 301 );
    assert.equal( res.headers.get( "Location" ), "https://hassanragai.dev/BuildReports/essentials/dev/" );
} );

test( "docs bare path maps to hub Prod", async () => {
    await docsWorker.fetch( req( "/Documentations/" ), docsEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs.pages.dev/" );
} );

test( "docs /dev/ and /prod/ map to the hub branches", async () => {
    await docsWorker.fetch( req( "/Documentations/dev/" ), docsEnv );
    assert.equal( lastUpstream, "https://zheaisnsaabn-docs.pages.dev/" );
    await docsWorker.fetch( req( "/Documentations/prod/" ), docsEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs.pages.dev/" );
} );

test( "docs repo-first package path maps to the package Prod site (case-insensitive)", async () => {
    await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/" ), docsEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs-layerresponse.pages.dev/" );
    await docsWorker.fetch( req( "/Documentations/essentials/layerresponse/" ), docsEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs-layerresponse.pages.dev/" );
} );

test( "docs repo-first package /dev/ maps to the package Dev site", async () => {
    await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/dev/" ), docsEnv );
    assert.equal( lastUpstream, "https://zheaisnsaabn-docs-layerresponse.pages.dev/" );
} );

test( "docs repo-first package /prod/<version>/ maps to the version site with the content path", async () => {
    await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/prod/0.9.0/api/" ), docsEnv );
    assert.equal( lastUpstream, "https://v-layerresponse-0-9-0.zheaisnsaabn-docs-layerresponse.pages.dev/api/" );
} );

test( "docs repo-first package content path proxies to the package Prod site", async () => {
    await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/api/ZhEaIsNsAaBn.LayerResponse/" ), docsEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs-layerresponse.pages.dev/api/ZhEaIsNsAaBn.LayerResponse/" );
} );

test( "docs legacy flat package URL redirects to the repo-first URL", async () => {
    const res = await docsWorker.fetch( req( "/Documentations/LayerResponse/dev/" ), docsEnv );
    assert.equal( res.status, 301 );
    assert.equal( res.headers.get( "Location" ), "https://hassanragai.dev/Documentations/Essentials/LayerResponse/dev/" );
} );

test( "docs repo root renders the repo package index", async () => {
    const res = await docsWorker.fetch( req( "/Documentations/Essentials/" ), docsEnv );
    assert.equal( res.status, 200 );
    const html = await res.text();
    assert.match( html, /ZhEaIsNsAaBn\.Essentials/ );
    assert.match( html, /href="\/Documentations\/Essentials\/LayerResponse\// );
    assert.match( html, /BuildReports\/essentials\// );
} );

test( "docs repo root without a slash redirects to the slashed repo root", async () => {
    const res = await docsWorker.fetch( req( "/Documentations/Essentials" ), docsEnv );
    assert.equal( res.status, 301 );
    assert.equal( res.headers.get( "Location" ), "https://hassanragai.dev/Documentations/Essentials/" );
} );

test( "docs collapsed repo serves its package and redirects the doubled segment", async () => {
    await docsWorker.fetch( req( "/Documentations/SlopThreshold/" ), docsEnv );
    assert.equal( lastUpstream, "https://zheaisnsaabn-docs-slopthreshold.pages.dev/" );
    const res = await docsWorker.fetch( req( "/Documentations/SlopThreshold/SlopThreshold/" ), docsEnv );
    assert.equal( res.status, 301 );
    assert.equal( res.headers.get( "Location" ), "https://hassanragai.dev/Documentations/SlopThreshold/" );
} );

test( "docs unknown package under a known repo is 404", async () => {
    assert.equal( ( await docsWorker.fetch( req( "/Documentations/Essentials/Nope/" ), docsEnv ) ).status, 404 );
} );

test( "docs pre-repo keys serve flat until the repo republishes", async () => {
    const legacyEnv = { DOCS: kv( {
        "docs:pkg:layerresponse:prod": { origin: "https://prod.zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z", package: "LayerResponse" },
    } ) };
    await docsWorker.fetch( req( "/Documentations/LayerResponse/" ), legacyEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs-layerresponse.pages.dev/" );
} );

test( "docs hub content path proxies to the hub Prod site", async () => {
    await docsWorker.fetch( req( "/Documentations/getting-started/" ), docsEnv );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs.pages.dev/getting-started/" );
} );

test( "docs hub landing generates the Packages list and sidebar links from the registry", async () => {
    const res = await docsWorker.fetch( req( "/Documentations/" ), docsEnv );
    assert.equal( res.status, 200 );
    const html = await res.text();
    // Placeholder filled: grouped by repo, repo-first links, description and branches.
    assert.match( html, /<h3><a href="\/Documentations\/Essentials\/">ZhEaIsNsAaBn\.Essentials<\/a><\/h3>/ );
    assert.match( html, /<h4><a href="\/Documentations\/Essentials\/LayerResponse\/">LayerResponse<\/a><\/h4>/ );
    assert.match( html, /<h3><a href="\/Documentations\/SlopThreshold\/">SlopThreshold<\/a><\/h3>/ );
    assert.match( html, /260-rule style guide/ );
    assert.match( html, /<a href="\/Documentations\/SlopThreshold\/dev\/">dev<\/a>/ );
    assert.doesNotMatch( html, /all documentations/ );
    // Sidebar nav gained the repo and package links.
    assert.match( html, /<li><a href="\/Documentations\/Essentials\/">ZhEaIsNsAaBn\.Essentials<\/a><\/li>/ );
    assert.match( html, /<li><a href="\/Documentations\/Essentials\/LayerResponse\/">LayerResponse<\/a><\/li>/ );
    assert.match( html, /<li><a href="\/Documentations\/SlopThreshold\/">SlopThreshold<\/a><\/li>/ );
} );

test( "docs hub branch root generates the Packages list too", async () => {
    const res = await docsWorker.fetch( req( "/Documentations/dev/" ), docsEnv );
    assert.equal( res.status, 200 );
    const html = await res.text();
    assert.match( html, /SlopThreshold/ );
} );

test( "docs /versions/ renders the hub and the packages with their versions", async () => {
    const res = await docsWorker.fetch( req( "/Documentations/versions/" ), docsEnv );
    assert.equal( res.status, 200 );
    const html = await res.text();
    assert.match( html, /LayerResponse/ );
    assert.match( html, /0\.9\.0/ );
    assert.match( html, /Hub/ );
    assert.match( html, /href="\/Documentations\/Essentials\/LayerResponse\// );
    assert.match( html, /ZhEaIsNsAaBn\.Essentials/ );
} );


test( "docs worker survives a malformed registry entry", async () => {
    const env = { DOCS: kv( {
        "docs:prod": { origin: "https://prod.zheaisnsaabn-docs.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z" },
        "docs:repo:essentials:pkg:layerresponse:dev": { origin: "https://zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Dev", commit: "eeeeeee5555555", status: "passed", updatedAt: "2026-11-28T04:00:00Z", package: "LayerResponse", repo: "essentials", repoName: "ZhEaIsNsAaBn.Essentials" },
        // Raw non-JSON text in KV: get(key, "json") rejects on this.
        "docs:repo:essentials:pkg:apiresponses:uat": "not-json{",
    } ) };
    const res = await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/dev/" ), env );
    assert.equal( res.status, 200 );
    assert.equal( lastUpstream, "https://zheaisnsaabn-docs-layerresponse.pages.dev/" );
    const hub = await docsWorker.fetch( req( "/Documentations/" ), env );
    assert.equal( hub.status, 200 );
} );

// --- KV list-quota outage (2026-12-10): list rejects, reads still work ---

const docsEntries = {
    "docs:prod": { origin: "https://prod.zheaisnsaabn-docs.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z" },
    "docs:repo:essentials:pkg:layerresponse:prod": { origin: "https://prod.zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z", package: "LayerResponse", repo: "essentials", repoName: "ZhEaIsNsAaBn.Essentials" },
    "docs:repo:essentials:pkg:layerresponse:dev": { origin: "https://zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Dev", commit: "eeeeeee5555555", status: "passed", updatedAt: "2026-11-28T04:00:00Z", package: "LayerResponse", repo: "essentials", repoName: "ZhEaIsNsAaBn.Essentials" },
    "docs:repo:essentials:pkg:layerresponse:prod:0.9.0": { origin: "https://v-layerresponse-0-9-0.zheaisnsaabn-docs-layerresponse.pages.dev", branch: "Prod", commit: "ddddddd4444444", status: "passed", updatedAt: "2026-11-28T03:00:00Z", package: "LayerResponse", repo: "essentials", repoName: "ZhEaIsNsAaBn.Essentials" },
};

test( "docs worker survives a failed KV list by serving the snapshot registry", async () => {
    const env = { DOCS: kv( {
        ...docsEntries,
        "meta:docs-registry-snapshot": { at: 1, entries: docsEntries },
    }, { failList: true } ) };
    const res = await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/dev/" ), env );
    assert.equal( res.status, 200 );
    assert.equal( lastUpstream, "https://zheaisnsaabn-docs-layerresponse.pages.dev/" );
    const hub = await docsWorker.fetch( req( "/Documentations/" ), env );
    assert.equal( hub.status, 200 );
    assert.match( await hub.text(), /LayerResponse/ );   // injection still generated from the snapshot
    const versions = await docsWorker.fetch( req( "/Documentations/versions/" ), env );
    assert.equal( versions.status, 200 );
    assert.match( await versions.text(), /0\.9\.0/ );
} );

test( "docs worker survives a failed KV list with no snapshot via direct key probes", async () => {
    const env = { DOCS: kv( docsEntries, { failList: true } ) };
    const hub = await docsWorker.fetch( req( "/Documentations/" ), env );
    assert.equal( hub.status, 200 );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-docs.pages.dev/" );
    const dev = await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/dev/" ), env );
    assert.equal( dev.status, 200 );
    assert.equal( lastUpstream, "https://zheaisnsaabn-docs-layerresponse.pages.dev/" );
    const version = await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/prod/0.9.0/" ), env );
    assert.equal( version.status, 200 );
    assert.equal( lastUpstream, "https://v-layerresponse-0-9-0.zheaisnsaabn-docs-layerresponse.pages.dev/" );
    const versions = await docsWorker.fetch( req( "/Documentations/versions/" ), env );
    assert.equal( versions.status, 200 );   // degraded render, never a throw
} );

test( "docs worker lists once per TTL and snapshots the registry", async () => {
    const store = kv( docsEntries );
    const env = { DOCS: store };
    await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/dev/" ), env );
    await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/dev/" ), env );
    assert.equal( store.listCalls, 1 );
    assert.deepEqual( store.puts, [ "meta:docs-registry-snapshot" ] );
} );

const reportsEntries = {
    "project:essentials:prod": { name: "ZhEaIsNsAaBn.Essentials", slug: "essentials", origin: "https://prod.zheaisnsaabn-reports-essentials.pages.dev", branch: "Prod", commit: "aaaaaaa1111111", status: "passed", updatedAt: "2026-11-28T03:00:00Z" },
    "project:essentials:dev": { name: "ZhEaIsNsAaBn.Essentials", slug: "essentials", origin: "https://zheaisnsaabn-reports-essentials.pages.dev", branch: "Dev", commit: "bbbbbbb2222222", status: "failed", updatedAt: "2026-11-28T04:00:00Z" },
};

test( "reports index survives a failed KV list by serving the snapshot registry", async () => {
    const env = { REPORTS: kv( {
        ...reportsEntries,
        "meta:reports-registry-snapshot": { at: 1, entries: reportsEntries },
    }, { failList: true } ) };
    const res = await reportsWorker.fetch( req( "/BuildReports/" ), env );
    assert.equal( res.status, 200 );
    assert.match( await res.text(), /ZhEaIsNsAaBn\.Essentials/ );
} );

test( "reports index degrades to 503 (never throws) when list fails with no snapshot, direct paths still serve", async () => {
    const env = { REPORTS: kv( reportsEntries, { failList: true } ) };
    const res = await reportsWorker.fetch( req( "/BuildReports/" ), env );
    assert.equal( res.status, 503 );
    assert.match( await res.text(), /temporarily unavailable/ );
    const direct = await reportsWorker.fetch( req( "/BuildReports/essentials/" ), env );
    assert.equal( direct.status, 200 );
    assert.equal( lastUpstream, "https://prod.zheaisnsaabn-reports-essentials.pages.dev/" );
} );

test( "reports worker survives a malformed registry entry", async () => {
    const env = { REPORTS: kv( {
        ...reportsEntries,
        // Raw non-JSON text in KV: get(key, "json") rejects on this.
        "project:broken:prod": "not-json{",
    } ) };
    const direct = await reportsWorker.fetch( req( "/BuildReports/broken/" ), env );
    assert.equal( direct.status, 404 );
    const index = await reportsWorker.fetch( req( "/BuildReports/" ), env );
    assert.equal( index.status, 200 );
    assert.match( await index.text(), /ZhEaIsNsAaBn\.Essentials/ );
} );

test( "reports worker lists once per TTL and snapshots the registry", async () => {
    const store = kv( reportsEntries );
    const env = { REPORTS: store };
    await reportsWorker.fetch( req( "/BuildReports/" ), env );
    await reportsWorker.fetch( req( "/BuildReports/" ), env );
    assert.equal( store.listCalls, 1 );
    assert.deepEqual( store.puts, [ "meta:reports-registry-snapshot" ] );
} );

// Snapshot writes share the daily write quota with the publisher's registry
// writes: a refresh that finds the registry unchanged must not spend one.
test( "docs worker skips the snapshot write when the registry is unchanged", async () => {
    const store = kv( {
        ...docsEntries,
        "meta:docs-registry-snapshot": { at: 1, entries: docsEntries },
    } );
    const env = { DOCS: store };
    await docsWorker.fetch( req( "/Documentations/Essentials/LayerResponse/dev/" ), env );
    assert.equal( store.listCalls, 1 );
    assert.deepEqual( store.puts, [] );
} );

test( "reports worker skips the snapshot write when the registry is unchanged", async () => {
    const store = kv( {
        ...reportsEntries,
        "meta:reports-registry-snapshot": { at: 1, entries: reportsEntries },
    } );
    const env = { REPORTS: store };
    await reportsWorker.fetch( req( "/BuildReports/" ), env );
    assert.equal( store.listCalls, 1 );
    assert.deepEqual( store.puts, [] );
} );
