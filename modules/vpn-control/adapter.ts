import type { ObservedVpnState, VpnPort, Mode, Node, Provider, ObservedRoute } from './contracts.ts'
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
  const sample = last === undefined ? null : record(last)
  const measuredAt = typeof sample?.time === 'string' ? Date.parse(sample.time) : NaN
  return {
    name: text(raw.name),
    type: text(raw.type),
    delay: sample === null ? null : delay(sample.delay),
    ...(Number.isFinite(measuredAt) ? {measuredAt} : {}),
  }
}

const GENERAL = {name:'GENERAL-GATE', on:'PROXY', off:'DIRECT'} as const
const AI = {name:'AI-GATE', on:'AI-NODES', off:'REJECT'} as const
const AI_SELECTOR = AI.on
const RESERVED: readonly string[] = [GENERAL.name, AI.name, AI_SELECTOR]
type Selector = { selected: string | null; members: string[] }

function providers(value: unknown): Provider[] {
  const raw = record(record(value).providers)
  const excluded = new Set(['DIRECT', 'REJECT', 'REJECT-DROP'])
  return Object.entries(raw).flatMap(([id, item]) => {
    const provider = record(item)
    if (provider.vehicleType === 'Compatible') return []
    if (!Array.isArray(provider.proxies))
      throw new VpnError('invalid', 'Mihomo вернул некорректный список серверов')
    const nodes = provider.proxies.map(node).filter(n =>
      !excluded.has(n.name) && !['dns', 'compatible', 'direct', 'reject', 'reject-drop', 'selector', 'urltest', 'fallback', 'loadbalance', 'relay'].includes(n.type.toLowerCase()),
    )
    return [{ id: text(id), name: provider.name === undefined ? text(id) : text(provider.name), kind: 'subscription' as const, ...(provider.vehicleType === 'HTTP' ? {refreshable:true} : {}), nodes: [...new Map(nodes.map(n => [n.name, n])).values()] }]
  })
}

function selector(proxies: Record<string, unknown>, group: string): Selector | null {
  const candidate = Object.hasOwn(proxies, group) ? proxies[group] : null
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null
  const raw = candidate as Record<string, unknown>
  if (raw.type !== 'Selector' || !Array.isArray(raw.all) || raw.all.some(v => typeof v !== 'string' || !v.length || v.length > 4096 || /[\u0000-\u001f\u007f]/u.test(v))) return null
  const members = raw.all as string[]
  if (raw.now != null && (typeof raw.now !== 'string' || !members.includes(raw.now))) return null
  return { selected: (raw.now as string | null | undefined) ?? null, members: [...new Set(members)] }
}

function observedRoute(proxies: Record<string, unknown>, binding: {name:string;on:string;off:string}, available: boolean): ObservedRoute {
  const gate = selector(proxies, binding.name)
  const valid = gate !== null && gate.members.length === 2 && gate.members.includes(binding.on) && gate.members.includes(binding.off)
  return {
    label: binding.name,
    selected: valid ? gate.selected === binding.on ? true : gate.selected === binding.off ? false : null : null,
    unavailable: !available ? 'group' : !valid ? 'gate' : null,
  }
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
      const groups = record(record(proxies).proxies)
      const independent = !RESERVED.includes(group)
      const selected = independent ? selector(groups, group) : null
      const subscriptions = providers(sources)
      const members = new Set(selected?.members ?? [])
      const list = subscriptions.map(provider => ({...provider, nodes: provider.nodes.filter(n => members.has(n.name))}))
      const ungrouped = [...members].filter(name =>
        !list.some(p => p.nodes.some(n => n.name === name)) && !['DIRECT', 'REJECT', 'REJECT-DROP'].includes(name),
      ).flatMap(name => {
        const raw = Object.hasOwn(groups, name) ? groups[name] : null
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
      const currentNode = list.flatMap(p => p.nodes).find(n => n.name === selected?.selected)
      const aiNodes = independent ? selector(groups, AI_SELECTOR) : null
      return {
        group, mode: currentMode, manualAvailable: selected !== null,
        activeProxy: selected?.selected ?? null, activeDelay: currentNode?.delay ?? null, providers: list,
        general: observedRoute(groups, GENERAL, group === GENERAL.on),
        ai: observedRoute(groups, AI, independent),
        aiNodes, subscriptionNodes: subscriptions.flatMap(p => p.nodes.map(n => n.name)),
        tunEnabled: typeof tun === 'boolean' ? tun : null,
      }
    } finally { abort.abort() }
  }

  async select(name: string, signal: AbortSignal): Promise<void> {
    await this.client.request(`/proxies/${encodeURIComponent(this.client.connection.group)}`, signal, 'PUT', { name })
  }

  async setGeneralRoute(enabled: boolean, signal: AbortSignal): Promise<void> {
    await this.client.request('/proxies/' + GENERAL.name, signal, 'PUT', { name: enabled ? GENERAL.on : GENERAL.off })
  }

  async setAiRoute(enabled: boolean, signal: AbortSignal): Promise<void> {
    await this.client.request('/proxies/' + AI.name, signal, 'PUT', { name: enabled ? AI.on : AI.off })
  }

  async selectAiNode(name: string, signal: AbortSignal): Promise<void> {
    await this.client.request('/proxies/' + AI_SELECTOR, signal, 'PUT', { name })
  }

  async refreshProvider(id: string, signal: AbortSignal): Promise<void> {
    await this.client.request('/providers/proxies/' + encodeURIComponent(id), signal, 'PUT', undefined, 20000)
  }

  async measureNode(name: string, signal: AbortSignal, providerId?: string): Promise<number | null> {
    const url = encodeURIComponent('https://www.gstatic.com/generate_204')
    const encoded = encodeURIComponent(name)
    const path = providerId === undefined ? `/proxies/${encoded}/delay` : `/providers/proxies/${encodeURIComponent(providerId)}/${encoded}/healthcheck`
    const raw = record(await this.client.request(`${path}?timeout=3000&url=${url}&expected=204`, signal))
    const measured = delay(raw.delay)
    if (measured === null) throw new VpnError('invalid', 'Некорректный результат проверки задержки Mihomo')
    return measured
  }

  async probe(signal: AbortSignal): Promise<Record<string, number | null>> {
    const group = encodeURIComponent(this.client.connection.group)
    const url = encodeURIComponent('https://www.gstatic.com/generate_204')
    const raw = record(await this.client.request(`/group/${group}/delay?timeout=3000&url=${url}`, signal))
    return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, delay(value)]))
  }
}
