import type { ObservedVpnState, Snapshot, ObservedRoute, RouteControl } from './contracts.ts'

export const hasNode = (state: ObservedVpnState, name: string | null) =>
  typeof name === 'string' && state.providers.some(provider => provider.nodes.some(node => node.name === name))
function route(mode: ObservedVpnState['mode'], observed: ObservedRoute, nodeReady: boolean): RouteControl {
  const allowed = observed.unavailable === null && mode === 'rule'
  return {
    label: observed.label,
    selected: allowed ? observed.selected : null,
    canEnable: allowed && nodeReady, canDisable: allowed,
    reason: observed.unavailable ?? (!allowed ? 'mode' : !nodeReady ? 'node' : null),
  }
}
export function project(state: ObservedVpnState): Snapshot {
  const {group,mode,activeProxy,activeDelay,providers,tunEnabled}=state
  const members = new Set(state.aiNodes?.members ?? [])
  const candidates = [...new Set(state.subscriptionNodes)].filter(name => members.has(name))
  const selected = state.aiNodes?.selected ?? null
  const eligible = selected !== null && candidates.includes(selected)
  return {
    group, mode, activeProxy, activeDelay, providers, tunEnabled,
    controls: {
      select: state.manualAvailable && providers.some(provider => provider.nodes.length > 0),
      general: route(mode, state.general, state.manualAvailable && hasNode(state, activeProxy)),
      ai: route(mode, state.ai, eligible),
    },
    aiSelection: {selected:eligible ? selected : null, candidates},
  }
}
