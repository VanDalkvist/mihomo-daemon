export type Mode = 'rule' | 'direct' | 'global'
export type Node = { name: string; type: string; delay: number | null }
export type Provider = { id: string; name: string; kind: 'subscription' | 'configured'; nodes: Node[] }
export const GENERAL_GATE = 'GENERAL-GATE' as const
export const AI_GATE = 'AI-GATE' as const
export const AI_NODES = 'AI-NODES' as const
export type GateState = { selected: string | null; options: string[] }
export type ObservedVpnState = {
  group: string
  mode: Mode
  activeProxy: string | null
  activeDelay: number | null
  providers: Provider[]
  generalGate: GateState | null
  aiGate: GateState | null
  aiNodes: GateState | null
  tunEnabled: boolean | null
}
export type RouteControl = {
  selected: boolean | null
  canEnable: boolean
  canDisable: boolean
  reason: 'gate' | 'group' | 'mode' | 'node' | null
}
export type Snapshot = Pick<ObservedVpnState, 'group' | 'mode' | 'activeProxy' | 'activeDelay' | 'providers' | 'tunEnabled'> & {
  controls: { select: boolean; general: RouteControl; ai: RouteControl }
  aiSelection: { selected: string | null; candidates: string[] }
}
export type VpnPort = {
  read(signal: AbortSignal): Promise<ObservedVpnState>
  select(name: string, signal: AbortSignal): Promise<void>
  selectAiNode(name: string, signal: AbortSignal): Promise<void>
  setGeneralRoute(enabled: boolean, signal: AbortSignal): Promise<void>
  setAiRoute(enabled: boolean, signal: AbortSignal): Promise<void>
  probe(signal: AbortSignal): Promise<Record<string, number | null>>
}
