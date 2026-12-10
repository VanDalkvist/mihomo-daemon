import { subscriptionNode } from './contracts.ts'
import type { Snapshot, Controls, GateState, RouteControl } from './contracts.ts'

type Facts = Pick<Snapshot, 'group' | 'mode' | 'activeProxy' | 'providers' | 'generalGate' | 'aiGate' | 'aiNodes'>
const exact = (gate: GateState | null, a: string, b: string) =>
  gate !== null && gate.options.length === 2 && gate.options.includes(a) && gate.options.includes(b)
export const hasNode = (state: Facts, name: string | null) =>
  name !== null && state.providers.some(provider => provider.nodes.some(node => node.name === name))
const generalReady = (state: Facts) => state.group === 'PROXY' && exact(state.generalGate, 'PROXY', 'DIRECT')
const aiReady = (state: Facts) => exact(state.aiGate, 'AI-NODES', 'REJECT')
export const coordinatedLayout = (state: Facts) => generalReady(state) && aiReady(state) && state.aiNodes !== null
const eligibleAi = (state: Facts) => {
  const name = state.aiNodes?.selected ?? null
  return name !== null && !!state.aiNodes?.options.includes(name) && subscriptionNode(state, name)
}
function route(state: Facts, gate: GateState | null, on: string, off: string, ready: boolean, nodeReady: boolean, reason: RouteControl['reason']): RouteControl {
  const selected = ready && state.mode === 'rule'
    ? gate?.selected === on ? true : gate?.selected === off ? false : null
    : null
  // Only a completely recognized topology may restore Rule implicitly.
  const allowed = ready && (state.mode === 'rule' || (state.mode !== null && coordinatedLayout(state)))
  return {
    selected, canEnable: allowed && nodeReady, canDisable: allowed,
    reason: !ready ? reason : !allowed ? 'mode' : !nodeReady ? 'node' : null,
  }
}
export function controlPolicy(state: Facts): { controls: Controls; enabled: boolean; aiEnabled: boolean } {
  const general = route(state, state.generalGate, 'PROXY', 'DIRECT', generalReady(state), hasNode(state, state.activeProxy), state.group !== 'PROXY' ? 'group' : 'gate')
  const ai = route(state, state.aiGate, 'AI-NODES', 'REJECT', aiReady(state), eligibleAi(state), 'gate')
  return {
    controls: {select: state.providers.some(provider => provider.nodes.length > 0), general, ai},
    enabled: general.selected === true && hasNode(state, state.activeProxy),
    aiEnabled: ai.selected === true && eligibleAi(state),
  }
}
