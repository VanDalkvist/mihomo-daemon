# Mihomo daemon

Standalone ownership of the existing Mihomo LaunchDaemon definition and a bounded, server-only controller client.
The native Mihomo binary is upstream software, not reimplemented or copied here.

## Existing installation
- Binary: /opt/homebrew/bin/mihomo (Homebrew).
- LaunchDaemon: io.github.metacubex.mihomo; source in launchd/.
- Runtime configuration/providers/cache remain /opt/homebrew/etc/mihomo.
- Loopback controller: http://127.0.0.1:9090; manual selector PROXY.
- Adoption is non-disruptive: no service restart, config rewrite, file relocation or cache deletion.
- Existing BB extension retains its previous code, paths and lifecycle. Hammerspoon is the maintained VPN panel consumer; the former Ultimate integrations are retired.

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
Former Ultimate integrations remain historical, pinned to their old releases; no ongoing support.

## VPN control (0.5)

The maintained Hammerspoon panel composes the injected VpnService and MihomoAdapter. The adapter alone maps physical route bindings into semantic observations; the service projects a single domain snapshot and validates explicit commands. An absent ordinary selector blocks its own actions only; AI membership is independently intersected with subscription membership. Probe reports measurement failure separately from snapshot refresh failure. Each operation writes at most one existing manual selector. Ordinary selection preserves AI selection, route gates and global mode; AI selection is explicit and limited to eligible subscription nodes. Gate toggles require Rule and valid individual gates. Global mode changes, automatic activation, automatic AI mirroring and profile editing are outside the contract. Readback reconciles a lost acknowledgement; no retry or multi-step effects. Independent external writers may race, so a response proves observed selector state only, not connectivity or traffic protection. No daemon lifecycle operations. Runtime readiness remains the separate checkRuntime API.

## Selected-node health (0.6)
VPN Control exposes a GET-only health sample: reads eligible selected node, measures that exact node and DIRECT in parallel using the existing HTTPS 204 target, then re-reads selection. Selection changes invalidate the node measurement. The direct and node outcomes remain distinct; failures are explicit, and the sample does not establish OS routing, all-site reachability or fail-closed behavior. Hosts own scheduling and display freshness.
