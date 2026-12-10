import { AI_GATE, AI_NODES, GENERAL_GATE } from './contracts.ts'
import type { ObservedVpnState, Snapshot, GateState, RouteControl } from './contracts.ts'

const exact = (gate: GateState | null, a: string, b: string) =>
  gate !== null && gate.options.length === 2 && gate.options.includes(a) && gate.options.includes(b)
export const hasNode = (state: ObservedVpnState, name: string | null) =>
  typeof name === 'string' && state.providers.some(provider => provider.nodes.some(node => node.name === name))
const independentGroup = (group: string) => ![GENERAL_GATE, AI_GATE, AI_NODES].some(name => name === group)
function route(mode: ObservedVpnState['mode'], gate: GateState | null, on: string, off: string, ready: boolean, nodeReady: boolean, reason: RouteControl['reason']): RouteControl {
  const allowed = ready && mode === 'rule'
  const selected = allowed ? gate?.selected === on ? true : gate?.selected === off ? false : null : null
  return {
    selected, canEnable: allowed && nodeReady, canDisable: allowed,
    reason: !ready ? reason : !allowed ? 'mode' : !nodeReady ? 'node' : null,
  }
}
export function project(state: ObservedVpnState): Snapshot {
  const {group,mode,activeProxy,activeDelay,providers,tunEnabled}=state
  const candidates = independentGroup(group) && state.aiNodes
    ? [...new Set(providers.filter(p => p.kind === 'subscription').flatMap(p => p.nodes.map(n => n.name)))].filter(name => state.aiNodes!.options.includes(name))
    : []
  const selected = state.aiNodes?.selected ?? null
  const eligible = selected !== null && candidates.includes(selected)
  const general = route(mode, state.generalGate, 'PROXY', 'DIRECT', group === 'PROXY' && exact(state.generalGate, 'PROXY', 'DIRECT'), hasNode(state, activeProxy), group !== 'PROXY' ? 'group' : 'gate')
  const ai = route(mode, state.aiGate, 'AI-NODES', 'REJECT', independentGroup(group) && exact(state.aiGate, 'AI-NODES', 'REJECT'), eligible, independentGroup(group) ? 'gate' : 'group')
  return {
    group, mode, activeProxy, activeDelay, providers, tunEnabled,
    controls: {select: independentGroup(group) && providers.some(provider => provider.nodes.length > 0), general, ai},
    aiSelection: {selected:eligible ? selected : null, candidates},
  }
}
