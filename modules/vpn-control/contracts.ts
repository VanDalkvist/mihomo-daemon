export type Mode = 'rule' | 'direct' | 'global'
export type Node = { name: string; type: string; delay: number | null; measuredAt?: number }
export type Provider = { id: string; name: string; kind: 'subscription' | 'configured'; refreshable?: boolean; nodes: Node[] }
export type ObservedRoute = {
  label: string
  selected: boolean | null
  unavailable: 'gate' | 'group' | null
}
export type ObservedVpnState = {
  group: string
  mode: Mode
  manualAvailable: boolean
  activeProxy: string | null
  activeDelay: number | null
  providers: Provider[]
  general: ObservedRoute
  ai: ObservedRoute
  aiNodes: { selected: string | null; members: string[] } | null
  subscriptionNodes: string[]
  tunEnabled: boolean | null
}
export type RouteControl = {
  label: string
  selected: boolean | null
  canEnable: boolean
  canDisable: boolean
  reason: 'gate' | 'group' | 'mode' | 'node' | null
}
export type Snapshot = Pick<ObservedVpnState, 'group' | 'mode' | 'activeProxy' | 'activeDelay' | 'providers' | 'tunEnabled'> & {
  controls: { select: boolean; general: RouteControl; ai: RouteControl }
  aiSelection: { selected: string | null; candidates: string[] }
}
export type ProbeResult =
  | { kind: 'measured'; state: Snapshot; delays: Record<string, number | null> }
  | { kind: 'measurement_failed'; state: Snapshot; cause: unknown }
export type VpnPort = {
  read(signal: AbortSignal): Promise<ObservedVpnState>
  select(name: string, signal: AbortSignal): Promise<void>
  selectAiNode(name: string, signal: AbortSignal): Promise<void>
  setGeneralRoute(enabled: boolean, signal: AbortSignal): Promise<void>
  setAiRoute(enabled: boolean, signal: AbortSignal): Promise<void>
  refreshProvider(id: string, signal: AbortSignal): Promise<void>
  measureNode(name: string, signal: AbortSignal, providerId?: string): Promise<number | null>
  probe(signal: AbortSignal): Promise<Record<string, number | null>>
}

// A sampled HTTPS check of the selected concrete node and Mihomo DIRECT outbound.
// This does not establish that all OS traffic uses either path.
export type HealthSample = {selected: string | null; delay: number | null; node: 'ok' | 'failed' | 'unknown'; direct: 'ok' | 'failed' | 'unknown'; nodeReason?: string; directReason?: string}
export type HealthResult = {state: Snapshot; health: HealthSample}

export type RefreshOutcome = {id:string; status:'updated'|'unconfirmed'|'not-attempted'}
export type RefreshResult = {state:Snapshot|null; outcomes:RefreshOutcome[]}
