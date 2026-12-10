import { AI_GATE, GENERAL_GATE, gatesReady, subscriptionNode, text } from './contracts.ts'
import type { Snapshot, VpnPort } from './contracts.ts'
import { MihomoError } from 'mihomo-daemon/contracts'

type Effect = () => Promise<void>
const invalid = (message: string): never => { throw new MihomoError('invalid', message) }
const hasNode = (state: Snapshot, name: string | null) =>
  name !== null && state.providers.some(provider => provider.nodes.some(node => node.name === name))

/** One shared policy for gate-aware clients. The host owns command serialization. */
export class VpnService {
  private readonly port: VpnPort
  constructor(port: VpnPort) { this.port = port }

  read(signal: AbortSignal): Promise<Snapshot> { return this.port.read(signal) }

  private requireGates(before: Snapshot) {
    if (!gatesReady(before))
      invalid('Группы маршрутизации VPN не настроены. Проверьте конфигурацию Mihomo.')
  }

  private async commit(effects: Effect[], confirmed: (state: Snapshot) => boolean, signal: AbortSignal): Promise<Snapshot> {
    let failure: unknown
    try {
      for (const effect of effects) {
        signal.throwIfAborted()
        await effect()
      }
    } catch (error) { failure = error }
    try {
      const after = await this.port.read(signal)
      if (confirmed(after)) return after
    } catch (error) { failure ??= error }
    throw new MihomoError('conflict', 'Изменение VPN не подтверждено; часть операций могла выполниться. Обновите состояние.', {cause: failure})
  }

  private restoreRule(before: Snapshot, effects: Effect[], signal: AbortSignal) {
    // Prepare the selected gates first; only then restore Rule so stale routing is
    // not deliberately activated by this command.
    if (before.mode !== 'rule') effects.push(() => this.port.setMode('rule', signal))
  }

  async select(input: string, signal: AbortSignal): Promise<Snapshot> {
    const name = text(input)
    const before = await this.port.read(signal)
    this.requireGates(before)
    if (!hasNode(before, name)) invalid('Сервер отсутствует в ручной группе VPN')
    const mirror = subscriptionNode(before, name) && Boolean(before.aiNodes?.options.includes(name))
    const effects: Effect[] = []
    if (before.activeProxy !== name) effects.push(() => this.port.select(name, signal))
    if (mirror && before.aiProxy !== name) effects.push(() => this.port.selectAiNode(name, signal))
    if (before.generalGate?.selected !== 'PROXY') effects.push(() => this.port.setGate(GENERAL_GATE, 'PROXY', signal))
    this.restoreRule(before, effects, signal)
    return this.commit(effects, after =>
      after.mode === 'rule' && after.activeProxy === name && after.generalGate?.selected === 'PROXY' &&
      (mirror ? after.aiProxy === name : after.aiProxy === before.aiProxy) && after.aiGate?.selected === before.aiGate?.selected, signal)
  }

  async power(enabled: boolean, signal: AbortSignal): Promise<Snapshot> {
    if (typeof enabled !== 'boolean') invalid('Некорректное состояние общего VPN')
    const before = await this.port.read(signal)
    this.requireGates(before)
    if (enabled && !hasNode(before, before.activeProxy)) invalid('Сначала выберите сервер VPN')
    const target = enabled ? 'PROXY' : 'DIRECT'
    const effects: Effect[] = []
    if (before.generalGate?.selected !== target) effects.push(() => this.port.setGate(GENERAL_GATE, target, signal))
    this.restoreRule(before, effects, signal)
    return this.commit(effects, after =>
      after.mode === 'rule' && after.generalGate?.selected === target &&
      after.aiGate?.selected === before.aiGate?.selected && after.activeProxy === before.activeProxy && after.aiProxy === before.aiProxy, signal)
  }

  async aiPower(enabled: boolean, signal: AbortSignal): Promise<Snapshot> {
    if (typeof enabled !== 'boolean') invalid('Некорректное состояние AI VPN')
    const before = await this.port.read(signal)
    this.requireGates(before)
    if (enabled && (!before.aiNodes?.selected || !before.aiNodes.options.includes(before.aiNodes.selected) || !subscriptionNode(before, before.aiNodes.selected)))
      invalid('Сначала выберите сервер из подписки для AI-трафика')
    const target = enabled ? 'AI-NODES' : 'REJECT'
    const effects: Effect[] = []
    if (before.aiGate?.selected !== target) effects.push(() => this.port.setGate(AI_GATE, target, signal))
    this.restoreRule(before, effects, signal)
    return this.commit(effects, after =>
      after.mode === 'rule' && after.aiGate?.selected === target &&
      after.generalGate?.selected === before.generalGate?.selected && after.activeProxy === before.activeProxy && after.aiProxy === before.aiProxy, signal)
  }

  probe(signal: AbortSignal): Promise<Record<string, number | null>> { return this.port.probe(signal) }
}
