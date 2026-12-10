import { AI_GATE, AI_NODES, GENERAL_GATE } from './contracts.ts'
import type { ObservedVpnState, VpnPort, Mode, Node, Provider, GateState } from './contracts.ts'
import { MihomoError as VpnError } from 'mihomo-daemon/contracts'
import type { MihomoClient } from 'mihomo-daemon/client'

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new VpnError('invalid', 'Mihomo вернул некорректные данные')
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 4096 || /[\u0000-\u001f\u007f]/u.test(value))
    throw new VpnError('invalid', 'Mihomo вернул некорректную строку')
  return value
}

function mode(value: unknown): Mode {
  if (value !== 'rule' && value !== 'direct' && value !== 'global')
    throw new VpnError('invalid', 'Mihomo вернул неизвестный режим')
  return value
}

function delay(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function node(value: unknown): Node {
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

function providers(value: unknown, selectable: string[]): Provider[] {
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

function selector(value: unknown, group: string) {
  const raw = record(record(record(value).proxies)[group])
  if (raw.type !== 'Selector' || !Array.isArray(raw.all) || raw.all.some(v => typeof v !== 'string' || !v.length || v.length > 4096))
    throw new VpnError('invalid', 'Группа VPN должна быть ручным селектором Mihomo')
  const selected = raw.now == null ? null : text(raw.now)
  return { selected, names: [...new Set(raw.all as string[])] }
}

function gateState(value: unknown, group: string): GateState | null {
  const candidate = record(record(value).proxies)[group]
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null
  const raw = candidate as Record<string, unknown>
  if (raw.type !== 'Selector' || !Array.isArray(raw.all) || raw.all.some(v => typeof v !== 'string' || !v.length || v.length > 4096 || /[\u0000-\u001f\u007f]/u.test(v))) return null
  const options = raw.all as string[]
  if (raw.now != null && (typeof raw.now !== 'string' || !options.includes(raw.now))) return null
  return { selected: (raw.now as string | null | undefined) ?? null, options }
}

export class MihomoAdapter implements VpnPort {
  private readonly client: Pick<MihomoClient, 'connection' | 'request'>
  constructor(client: Pick<MihomoClient, 'connection' | 'request'>) { this.client = client }

  async read(signal: AbortSignal): Promise<ObservedVpnState> {
    const group = this.client.connection.group
    const abort = new AbortController()
    const joined = AbortSignal.any([signal, abort.signal])
    try {
      const [config, proxies, sources] = await Promise.all([
        this.client.request('/configs', joined),
        this.client.request('/proxies', joined),
        this.client.request('/providers/proxies', joined),
      ])
      const selected = selector(proxies, group)
      const list = providers(sources, selected.names)
      const ungrouped = selected.names.filter(name =>
        !list.some(p => p.nodes.some(n => n.name === name)) && !['DIRECT', 'REJECT', 'REJECT-DROP'].includes(name),
      ).flatMap(name => {
        const raw = record(record(proxies).proxies)[name]
        if (!raw || record(raw).all !== undefined) return []
        const candidate = node({ ...record(raw), name })
        return ['dns', 'compatible', 'direct', 'reject', 'reject-drop', 'selector', 'urltest', 'fallback', 'loadbalance', 'relay'].includes(candidate.type.toLowerCase()) ? [] : [candidate]
      })
      if (ungrouped.length) {
        let id = '__configured__'
        while (list.some(provider => provider.id === id)) id += '_'
        list.push({ id, name: 'Другие серверы', kind: 'configured', nodes: ungrouped })
      }
      const currentConfig = record(config)
      const currentMode = mode(currentConfig.mode)
      const tun = currentConfig.tun && typeof currentConfig.tun === 'object' && !Array.isArray(currentConfig.tun) ? record(currentConfig.tun).enable : null
      const currentNode = list.flatMap(p => p.nodes).find(n => n.name === selected.selected)
      const generalGate = gateState(proxies, GENERAL_GATE)
      const aiGate = gateState(proxies, AI_GATE)
      const aiNodes = gateState(proxies, AI_NODES)
      return {
        group, mode: currentMode,
        activeProxy: selected.selected, activeDelay: currentNode?.delay ?? null, providers: list,
        generalGate, aiGate, aiNodes,
        tunEnabled: typeof tun === 'boolean' ? tun : null,
      }
    } finally { abort.abort() }
  }

  async select(name: string, signal: AbortSignal): Promise<void> {
    await this.client.request(`/proxies/${encodeURIComponent(this.client.connection.group)}`, signal, 'PUT', { name })
  }

  async setGeneralRoute(enabled: boolean, signal: AbortSignal): Promise<void> {
    await this.client.request('/proxies/' + GENERAL_GATE, signal, 'PUT', { name: enabled ? 'PROXY' : 'DIRECT' })
  }

  async setAiRoute(enabled: boolean, signal: AbortSignal): Promise<void> {
    await this.client.request('/proxies/' + AI_GATE, signal, 'PUT', { name: enabled ? 'AI-NODES' : 'REJECT' })
  }

  async selectAiNode(name: string, signal: AbortSignal): Promise<void> {
    await this.client.request('/proxies/AI-NODES', signal, 'PUT', { name })
  }

  async probe(signal: AbortSignal): Promise<Record<string, number | null>> {
    const group = encodeURIComponent(this.client.connection.group)
    const url = encodeURIComponent('https://www.gstatic.com/generate_204')
    const raw = record(await this.client.request(`/group/${group}/delay?timeout=3000&url=${url}`, signal))
    return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, delay(value)]))
  }
}
