/**
 * Painel de diagnóstico de rede/performance em tempo real para o multiplayer.
 * Mostra RTT (média e P95), FPS, jogadores conectados, transporte ativo (WebSocket vs HTTP Fallback),
 * frequência de mensagens (TX/RX Hz) e consumo de banda (KB/s).
 */
import type { RealtimeMetrics } from './realtimeClient';

export class RealtimeDiagnosticsPanel {
  private root: HTMLDivElement;
  private toggleBtn: HTMLButtonElement;
  private bodyEl: HTMLDivElement;
  private open = false;
  private frames = 0;
  private fps = 60;
  private lastFpsTs = performance.now();

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.style.cssText = [
      'position:fixed',
      'bottom:14px',
      'right:14px',
      'z-index:1250',
      'display:flex',
      'flex-direction:column',
      'align-items:flex-end',
      'gap:6px',
      'pointer-events:none',
      'font-family:Inter,system-ui,monospace',
    ].join(';');

    this.bodyEl = document.createElement('div');
    this.bodyEl.style.cssText = [
      'display:none',
      'padding:10px 12px',
      'border-radius:10px',
      'background:rgba(7,13,26,0.92)',
      'border:1px solid rgba(56,189,248,0.45)',
      'color:#e2e8f0',
      'font-size:11px',
      'line-height:1.55',
      'min-width:215px',
      'box-shadow:0 10px 28px rgba(0,0,0,0.55)',
      'pointer-events:auto',
    ].join(';');

    this.toggleBtn = document.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.title = 'Diagnóstico de Rede Multiplayer (F9)';
    this.toggleBtn.textContent = '📡 Rede';
    this.toggleBtn.style.cssText = [
      'padding:5px 10px',
      'border-radius:8px',
      'border:1px solid rgba(56,189,248,0.45)',
      'background:rgba(7,13,26,0.85)',
      'color:#bae6fd',
      'font-size:11px',
      'font-weight:700',
      'cursor:pointer',
      'pointer-events:auto',
    ].join(';');
    this.toggleBtn.addEventListener('click', () => this.toggle());

    this.root.append(this.bodyEl, this.toggleBtn);
    parent.appendChild(this.root);
  }

  toggle(): void {
    this.open = !this.open;
    this.bodyEl.style.display = this.open ? 'block' : 'none';
  }

  setPositionForMobile(isNarrow: boolean): void {
    this.root.style.bottom = isNarrow ? '126px' : '14px';
    this.root.style.right = '14px';
  }

  tickFrame(nowMs: number, metrics: RealtimeMetrics, playerCount: number): void {
    this.frames += 1;
    const elapsed = nowMs - this.lastFpsTs;
    if (elapsed >= 500) {
      this.fps = Math.round((this.frames * 1000) / elapsed);
      this.frames = 0;
      this.lastFpsTs = nowMs;

      const badgeColor = metrics.mode === 'websocket' ? '#4ade80' : '#fbbf24';
      const modeText =
        metrics.mode === 'websocket'
          ? '🟢 WebSocket (DO)'
          : metrics.mode === 'connecting'
            ? '🔄 Conectando WS...'
            : '🟡 HTTP Fallback';
      this.toggleBtn.textContent = `📡 ${metrics.rttMs || '--'}ms · ${this.fps} FPS`;
      this.toggleBtn.style.borderColor = badgeColor;

      if (this.open) {
        const txKb = (metrics.txBytesPerSec / 1024).toFixed(1);
        const rxKb = (metrics.rxBytesPerSec / 1024).toFixed(1);
        this.bodyEl.innerHTML =
          `<div style="font-weight:700;color:#38bdf8;margin-bottom:4px;">📡 Telemetria Multiplayer</div>` +
          `<div>Transporte: <strong>${modeText}</strong></div>` +
          `<div>Ping / RTT: <strong>${metrics.rttMs} ms</strong> (P95: ${metrics.p95RttMs} ms)</div>` +
          `<div>Propagação: <strong>${metrics.lastPropagationMs} ms</strong></div>` +
          `<div>FPS Local: <strong>${this.fps}</strong></div>` +
          `<div>Jogadores: <strong>${playerCount}</strong></div>` +
          `<div>Frequência: <strong>TX ${metrics.txHz} Hz · RX ${metrics.rxHz} Hz</strong></div>` +
          `<div>Banda: <strong>↑ ${txKb} KB/s · ↓ ${rxKb} KB/s</strong></div>` +
          `<div>Reconexões: <strong>${metrics.reconnectCount}</strong></div>`;
      }
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
