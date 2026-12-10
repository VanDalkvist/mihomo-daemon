import { MihomoError as VpnError } from 'mihomo-daemon/contracts'
import type { IssueCode } from 'mihomo-daemon/contracts'
export type Mode = 'rule' | 'direct' | 'global'
export type Issue = { code: IssueCode; message: string }
export type Node = { name: string; type: string; delay: number | null }
export type Provider = { id: string; name: string; kind: 'subscription' | 'configured'; nodes: Node[] }
export const GENERAL_GATE = 'GENERAL-GATE' as const
export const AI_GATE = 'AI-GATE' as const
export const AI_NODES = 'AI-NODES' as const
export type GateName = typeof GENERAL_GATE | typeof AI_GATE | typeof AI_NODES
export type GateState = { selected: string | null; options: string[] }
export type Snapshot = {
  issue: Issue | null
  /** Controller mode/selection hint only; never an assertion of traffic protection. */
  enabled: boolean
  aiEnabled: boolean
  controlsReady: boolean
  mode: Mode | null
  activeProxy: string | null
  activeDelay: number | null
  version: string | null
  group: string
  providers: Provider[]
  generalGate: GateState | null
  aiGate: GateState | null
  aiNodes: GateState | null
  aiProxy: string | null
  tunEnabled: boolean | null
}
export type Context = { signal: AbortSignal }
export type VpnPort = {
  read(signal: AbortSignal): Promise<Snapshot>
  select(name: string, signal: AbortSignal): Promise<void>
  setMode(mode: 'rule', signal: AbortSignal): Promise<void>
  setGate(group: typeof GENERAL_GATE | typeof AI_GATE, selected: 'PROXY' | 'DIRECT' | 'REJECT' | 'AI-NODES', signal: AbortSignal): Promise<void>
  selectAiNode(name: string, signal: AbortSignal): Promise<void>
  probe(signal: AbortSignal): Promise<Record<string, number | null>>
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new VpnError('invalid', 'Mihomo вернул некорректные данные')
  return value as Record<string, unknown>
}

export function text(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 4096 || /[\u0000-\u001f\u007f]/u.test(value))
    throw new VpnError('invalid', 'Mihomo вернул некорректную строку')
  return value
}

export function mode(value: unknown): Mode {
  if (value !== 'rule' && value !== 'direct' && value !== 'global')
    throw new VpnError('invalid', 'Mihomo вернул неизвестный режим')
  return value
}

export function delay(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function node(value: unknown): Node {
  const raw = record(value)
  if (raw.history !== undefined && !Array.isArray(raw.history))
    throw new VpnError('invalid', 'Mihomo вернул некорректную историю задержек')
  const history = raw.history as unknown[] | undefined
  const last = history?.at(-1)
  return {
    name: text(raw.name),
    type: text(raw.type),
    delay: last === undefined ? null : delay(record(last).delay),
  }
}

export function providers(value: unknown, selectable: string[]): Provider[] {
  const raw = record(record(value).providers)
  const allowed = new Set(selectable)
  const excluded = new Set(['DIRECT', 'REJECT', 'REJECT-DROP'])
  return Object.entries(raw).flatMap(([id, item]) => {
    const provider = record(item)
    if (provider.vehicleType === 'Compatible') return []
    if (!Array.isArray(provider.proxies))
      throw new VpnError('invalid', 'Mihomo вернул некорректный список серверов')
    const nodes = provider.proxies.map(node).filter(n =>
      allowed.has(n.name) && !excluded.has(n.name) && !['dns', 'compatible', 'direct', 'reject', 'reject-drop', 'selector', 'urltest', 'fallback', 'loadbalance', 'relay'].includes(n.type.toLowerCase()),
    )
    return [{ id: text(id), name: provider.name === undefined ? text(id) : text(provider.name), kind: 'subscription' as const, nodes: [...new Map(nodes.map(n => [n.name, n])).values()] }]
  })
}

export function selector(value: unknown, group: string) {
  const raw = record(record(record(value).proxies)[group])
  if (raw.type !== 'Selector' || !Array.isArray(raw.all) || raw.all.some(v => typeof v !== 'string' || !v.length || v.length > 4096))
    throw new VpnError('invalid', 'Группа VPN должна быть ручным селектором Mihomo')
  const selected = raw.now == null ? null : text(raw.now)
  return { selected, names: [...new Set(raw.all as string[])] }
}

export function gateState(value: unknown, group: GateName): GateState | null {
  const proxies = record(record(value).proxies)
  const candidate = proxies[group]
  if (candidate === undefined) return null
  const raw = record(candidate)
  if (raw.type !== 'Selector' || !Array.isArray(raw.all) || raw.all.some(v => typeof v !== 'string'))
    return null
  return {
    selected: raw.now == null ? null : text(raw.now),
    options: raw.all as string[],
  }
}


export function gatesReady(state: Pick<Snapshot, 'group' | 'generalGate' | 'aiGate' | 'aiNodes'>): boolean {
  const exact = (gate: GateState | null, a: string, b: string) =>
    gate !== null && gate.options.length === 2 && gate.options.includes(a) && gate.options.includes(b)
  // The documented routing layout refers to the literal PROXY group. A
  // differently configured manual group is readable but not safe to command.
  return state.group === 'PROXY' && exact(state.generalGate, 'PROXY', 'DIRECT') &&
    exact(state.aiGate, 'AI-NODES', 'REJECT') && state.aiNodes !== null
}

export function subscriptionNode(state: Pick<Snapshot, 'providers'>, name: string | null): boolean {
  return name !== null && state.providers.some(provider =>
    provider.kind === 'subscription' && provider.nodes.some(node => node.name === name))
}
