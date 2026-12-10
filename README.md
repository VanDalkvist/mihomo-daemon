# Mihomo daemon

Standalone ownership of the existing Mihomo LaunchDaemon definition and a bounded, server-only controller client.
The native Mihomo binary is upstream software, not reimplemented or copied here.

## Existing installation
- Binary: /opt/homebrew/bin/mihomo (Homebrew).
- LaunchDaemon: io.github.metacubex.mihomo; source in launchd/.
- Runtime configuration/providers/cache remain /opt/homebrew/etc/mihomo.
- Loopback controller: http://127.0.0.1:9090; manual selector PROXY.
- Adoption is non-disruptive: no service restart, config rewrite, file relocation or cache deletion.
- Existing BB extension retains its previous code, paths and lifecycle. Ultimate uses this repository as a pinned submodule dependency, not the BB plugin.

## Controller library
src/connection.ts loads only MIHOMO_API_URL, MIHOMO_API_SECRET, MIHOMO_PROXY_GROUP from ~/Projects/.env.
src/client.ts provides bounded abortable HTTP transport with redirects denied and sanitized errors.
src/runtime.ts checks the existing daemon read-only. src/contracts.ts carries connection/error contracts.
Consumers call the library from their server; no API secret or raw configuration enters browser responses.

## Service source
launchd/io.github.metacubex.mihomo.plist is extracted byte-for-byte from the existing BB service asset.
Do not run the old BB install/uninstall scripts as part of installing Ultimate: they stop processes, edit TUN and remove cache.
There is intentionally no automatic installer or service supervisor here. On another machine install official Mihomo via Homebrew, supply a private config and explicitly review/adapt the plist before using native launchctl.
No live YAML/subscriptions, credential URLs or native binaries are committed.

## Checks
Node 26+. npm test. node scripts/check.ts performs a GET-only readiness check.

## Publication and portability
The source repository is public; package.json private:true only prevents accidental npm publication. No upstream Mihomo binary or running VPN data is included. The controller wrapper and service-definition source are licensed under [MIT](LICENSE). This does not relicense the separate upstream Mihomo binary.
The plist is an Apple-Silicon Homebrew example that runs Mihomo as root; it is not a cross-platform installer and must be reviewed before use on another machine. Readiness proves only a controller /version response, not correct traffic routing, DNS leak prevention or a kill switch.
The Ultimate integration is published as a sanitized snapshot in [ultimate-extensions/extensions/vpn](https://github.com/VanDalkvist/ultimate-extensions/tree/main/extensions/vpn), with this repository pinned via public HTTPS.

## VPN control (0.3)

`mihomo-daemon/vpn-control` provides a shared, host-neutral `VpnService` with an injected `VpnPort` and `MihomoAdapter`. The latter reads configured selector membership and live subscription providers, preserves original node names and history latency, and exports only scoped DTO fields. Rule/Direct/Global are observed, but explicit general and AI controls target existing GENERAL-GATE and AI-GATE selectors. Subscription node selection mirrors only members of AI-NODES. Commands prepare selector changes before restoring Rule; they never set global Direct or Global and reconcile by readback. Each route exposes independent selected/canEnable/canDisable/reason state. Manual selection works in partial layouts and preserves all gates and mode; restoring Rule requires a recognized complete layout. AI disable requires only a valid AI gate in Rule, while enable requires an eligible subscription node. No config migration or installer is executed. All credential resolution stays in host composition. Independent hosts may race; serialize operations per host and refresh on conflict. No traffic protection claim follows from a controller snapshot.

Derived from the published MIT-licensed [Ultimate VPN extension](https://github.com/VanDalkvist/ultimate-extensions/tree/main/extensions/vpn) source revision c9a1b24b38ea653d1781de764baa43991c359f26. Existing transport API remains unchanged for independent consumers.
