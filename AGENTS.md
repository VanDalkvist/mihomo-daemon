# mihomo-daemon

Independent source of the existing Mihomo service definition and controller connection/client.
Read [Projects Home / AGENTS.md](https://github.com/VanDalkvist/projects-home/blob/main/AGENTS.md) (MAIN-001, Development-first, MOD-001), including from a standalone checkout. No code in this repository may automatically stop/restart/install/reconfigure a daemon.
The existing BB plugin remains untouched and retains its old independent implementation.
Keep live config, subscription URLs, databases and binaries OUT of git. Credentials only in ~/Projects/.env.
Runtime probes are GET-only; UI consumers explicitly own any runtime mutations.
Tests use scripted loopback servers. Native node:test, Node >=26, no third-party production dependency.
Follow workspace arch rules and independent review gates. main plus annotated checkpoint; the source repository is public. Never publish working configuration or credentials.


## VPN control
`modules/vpn-control/index.ts` owns the host-neutral VPN control contract. The service depends on its semantic VpnPort, the adapter translates public Mihomo API calls, and callers compose both with the existing server-only transport. Read paths are GET-only; explicit commands target exactly one existing manual selector. Gate actions require Rule; no global mode changes, implicit activation, profile/YAML change, TUN mutation or daemon lifecycle operation. Hammerspoon is the maintained consumer; Ultimate integrations are retired. Hosts own queueing and UI. See README and the module's scripted HTTP tests.

Explicit subscription refresh is owner-authorized: only HTTP provider IDs from a fresh inventory, bounded PUT per provider, no automatic retries or selector writes, then readback and per-provider outcome. Read and probe paths remain GET-only.
