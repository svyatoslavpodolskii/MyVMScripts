// ==UserScript==
// @name         WoToM — полезные инструменты
// @namespace    uplink-wotom-utilities
// @version      1.2.1
// @description  Обновление карточки договора и диагностика доступности IP.
// @author       Svyatoslav Podolskii
// @homepageURL  https://github.com/svyatoslavpodolskii/MyVMScripts
// @supportURL   https://github.com/svyatoslavpodolskii/MyVMScripts/issues
// @updateURL    https://raw.githubusercontent.com/svyatoslavpodolskii/MyVMScripts/main/WoToM%20%E2%80%94%20%D0%BF%D0%BE%D0%BB%D0%B5%D0%B7%D0%BD%D1%8B%D0%B5%20%D0%B8%D0%BD%D1%81%D1%82%D1%80%D1%83%D0%BC%D0%B5%D0%BD%D1%82%D1%8B.user.js
// @downloadURL  https://raw.githubusercontent.com/svyatoslavpodolskii/MyVMScripts/main/WoToM%20%E2%80%94%20%D0%BF%D0%BE%D0%BB%D0%B5%D0%B7%D0%BD%D1%8B%D0%B5%20%D0%B8%D0%BD%D1%81%D1%82%D1%80%D1%83%D0%BC%D0%B5%D0%BD%D1%82%D1%8B.user.js
// @match        https://wotom.net/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  let timer;
  let busy = false;
  let pingTimer;
  let pingDialog;
  let pingControllers = [];
  const configKey = 'wtu-ping-config';
  const ipConfigKey = 'wtu-ping-targets';
  const maxSamples = 60;

  function activeTile(header) {
    const dialog = header.closest('.msgbboxClass');
    const roots = [...dialog.querySelectorAll('[id="userSearchContainer"]')].filter(root => root.getClientRects().length);
    // Вкладка «История» может скрывать плитку, но выбранный договор остаётся тем же.
    const tiles = roots.flatMap(root => [...root.querySelectorAll('.vgTileSelected[onclick]')])
      .filter(tile => /^\s*loadSearchDNum\s*\(/.test(tile.getAttribute('onclick') || ''));
    return tiles.length === 1 ? tiles[0] : null;
  }

  function savedConfig() {
    try { return JSON.parse(sessionStorage.getItem(configKey) || '{}'); } catch { return {}; }
  }

  function savedTargets() {
    try { return JSON.parse(localStorage.getItem(ipConfigKey) || '{}'); } catch { return {}; }
  }

  function isValidIp(value) {
    const parts = value.split('.');
    return parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
  }

  function stopPing() {
    clearInterval(pingTimer);
    pingTimer = undefined;
    pingControllers.forEach(controller => controller.abort());
    pingControllers = [];
    pingDialog?.remove();
    pingDialog = null;
  }

  function addPingModalStyles() {
    if (document.getElementById('wtu-ping-style')) return;
    const style = document.createElement('style');
    style.id = 'wtu-ping-style';
    style.textContent = `
      .wtu-ping-backdrop { position:fixed; inset:0; z-index:2147483646; display:grid; place-items:center; background:#0008; font:14px Arial,sans-serif; }
      .wtu-ping-panel { width:min(560px,calc(100vw - 32px)); max-height:calc(100vh - 32px); overflow:auto; box-sizing:border-box; padding:18px; border:1px solid #bbb; border-radius:8px; background:#fff; color:#222; box-shadow:0 8px 32px #0005; }
      .wtu-ping-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:12px; font-size:17px; font-weight:bold; }
      .wtu-ping-head button { border:0; background:transparent; color:#555; font-size:22px; cursor:pointer; }
      .wtu-ping-config { display:grid; grid-template-columns:1fr; gap:7px; margin-bottom:12px; }
      .wtu-ping-config input { box-sizing:border-box; width:100%; padding:7px; border:1px solid #aaa; border-radius:4px; }
      .wtu-ping-targets { display:grid; grid-template-columns:1fr; gap:7px; margin:10px 0; }
      .wtu-ping-targets label { display:grid; grid-template-columns:115px 1fr; align-items:center; gap:8px; }
      .wtu-ping-targets input { box-sizing:border-box; width:100%; padding:7px; border:1px solid #aaa; border-radius:4px; }
      .wtu-ping-status { min-height:20px; margin:9px 0; color:#555; }
      .wtu-ping-stats { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; margin:12px 0; }
      .wtu-ping-stat { padding:8px; border-radius:4px; background:#f2f5f8; }
      .wtu-ping-chart { display:block; width:100%; height:150px; border:1px solid #ddd; }
      .wtu-ping-action { padding:7px 12px; border:0; border-radius:4px; background:#1976d2; color:#fff; cursor:pointer; }
      .wtu-ping-action:hover { background:#1565c0; }
      .msgbboxClass .wtu-ping-button { margin-left:6px; padding:2px 7px; border:0; border-radius:4px; background:#1976d2; color:white; cursor:pointer; font:12px Arial,sans-serif; }
      .msgbboxClass .wtu-ping-button:hover { background:#1565c0; }
    `;
    document.head.append(style);
  }

  function drawChart(canvas, series) {
    const ctx = canvas.getContext('2d');
    const width = canvas.clientWidth || 500;
    const height = canvas.clientHeight || 150;
    const scale = window.devicePixelRatio || 1;
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.scale(scale, scale);
    ctx.clearRect(0, 0, width, height);
    const values = series.flatMap(item => item.samples.map(sample => sample.ms).filter(Number.isFinite));
    const max = Math.max(100, ...values) * 1.15;
    ctx.font = '11px Arial';
    ctx.fillStyle = '#666';
    ctx.fillText(`${Math.round(max)} мс`, 5, 12);
    ctx.fillText('0', 5, height - 4);
    ctx.strokeStyle = '#ddd';
    ctx.beginPath();
    ctx.moveTo(36, 16);
    ctx.lineTo(36, height - 16);
    ctx.lineTo(width - 5, height - 16);
    ctx.stroke();
    series.forEach((item, index) => {
      ctx.strokeStyle = index ? '#ef6c00' : '#1976d2';
      ctx.beginPath();
      let started = false;
      item.samples.forEach((sample, sampleIndex) => {
        if (!Number.isFinite(sample.ms)) { started = false; return; }
        const x = 38 + (sampleIndex / Math.max(1, maxSamples - 1)) * (width - 46);
        const y = height - 17 - (sample.ms / max) * (height - 38);
        if (started) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        started = true;
      });
      ctx.stroke();
    });
  }

  async function pingOnce(endpoint, token, item, signal) {
    const response = await fetch(`${endpoint.replace(/\/$/, '')}/api/ping`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: item.ip }), signal, cache: 'no-store'
    });
    if (!response.ok) throw new Error(response.status === 401 ? 'Неверный токен' : `HTTP ${response.status}`);
    return response.json();
  }

  function renderPingStats(panel, series, status) {
    const stats = panel.querySelector('.wtu-ping-stats');
    stats.replaceChildren();
    for (const item of series) {
      const received = item.samples.filter(sample => Number.isFinite(sample.ms));
      const lost = item.samples.length - received.length;
      const avg = received.length ? received.reduce((sum, sample) => sum + sample.ms, 0) / received.length : null;
      [
        `${item.label} · ${item.ip}`,
        `Потери: ${item.samples.length ? Math.round(lost / item.samples.length * 100) : 0}% (${lost}/${item.samples.length})`,
        `Задержка: ${avg === null ? '—' : `${avg.toFixed(1)} мс ср.`}`,
        `Мин/макс: ${received.length ? `${Math.min(...received.map(s => s.ms)).toFixed(1)} / ${Math.max(...received.map(s => s.ms)).toFixed(1)} мс` : '—'}`
      ].forEach(text => {
        const cell = document.createElement('div');
        cell.className = 'wtu-ping-stat';
        cell.textContent = text;
        stats.append(cell);
      });
    }
    panel.querySelector('.wtu-ping-status').textContent = status;
    drawChart(panel.querySelector('canvas'), series);
  }

  function openPing(button) {
    if (pingDialog) return;
    addPingModalStyles();
    const config = savedConfig();
    const targets = savedTargets();
    const backdrop = document.createElement('div');
    backdrop.className = 'wtu-ping-backdrop';
    backdrop.innerHTML = `
      <section class="wtu-ping-panel" role="dialog" aria-modal="true" aria-label="ICMP ping">
        <div class="wtu-ping-head"><span>Непрерывный ping</span><button type="button" aria-label="Закрыть">×</button></div>
        <div class="wtu-ping-config"><input class="wtu-ping-endpoint" type="url" placeholder="HTTPS-адрес сервиса ping" aria-label="Адрес сервиса"><input class="wtu-ping-token" type="password" placeholder="Токен доступа" aria-label="Токен доступа" autocomplete="off"></div>
        <div class="wtu-ping-targets">
          <label>Коммутатор<input class="wtu-ping-switch-ip" type="text" inputmode="decimal" placeholder="Введите IP коммутатора"></label>
          <label>Абонент<input class="wtu-ping-user-ip" type="text" inputmode="decimal" placeholder="Введите IP абонента"></label>
        </div><button class="wtu-ping-action" type="button">Начать</button>
        <div class="wtu-ping-status" role="status">Введите один или оба IP-адреса.</div>
        <div class="wtu-ping-stats"></div><canvas class="wtu-ping-chart" aria-label="График задержки"></canvas>
      </section>`;
    const panel = backdrop.querySelector('.wtu-ping-panel');
    const endpointInput = panel.querySelector('.wtu-ping-endpoint');
    const tokenInput = panel.querySelector('.wtu-ping-token');
    endpointInput.value = config.endpoint || '';
    tokenInput.value = config.token || '';
    const switchIpInput = panel.querySelector('.wtu-ping-switch-ip');
    const userIpInput = panel.querySelector('.wtu-ping-user-ip');
    switchIpInput.value = targets.switchIp || '';
    userIpInput.value = targets.userIp || '';
    const persistTargets = () => {
      try {
        localStorage.setItem(ipConfigKey, JSON.stringify({ switchIp: switchIpInput.value.trim(), userIp: userIpInput.value.trim() }));
      } catch {}
    };
    switchIpInput.addEventListener('change', persistTargets);
    userIpInput.addEventListener('change', persistTargets);
    document.body.append(backdrop);
    pingDialog = backdrop;
    const close = () => stopPing();
    panel.querySelector('.wtu-ping-head button').addEventListener('click', close);
    backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
    const onKey = event => {
      if (event.key === 'Escape' && pingDialog) { close(); document.removeEventListener('keydown', onKey); }
    };
    document.addEventListener('keydown', onKey);
    panel.querySelector('.wtu-ping-action').addEventListener('click', async event => {
      if (pingTimer) return;
      const endpoint = endpointInput.value.trim();
      const token = tokenInput.value.trim();
      const enteredTargets = [
        { label: 'Коммутатор', ip: switchIpInput.value.trim() },
        { label: 'Абонент', ip: userIpInput.value.trim() }
      ].filter(target => target.ip);
      const selected = enteredTargets.filter((target, index, all) => all.findIndex(other => other.ip === target.ip) === index);
      if (!/^https:\/\//i.test(endpoint) || !token || !selected.length || selected.some(target => !isValidIp(target.ip))) {
        panel.querySelector('.wtu-ping-status').textContent = 'Нужны HTTPS-адрес, токен и один или два корректных IPv4-адреса.';
        return;
      }
      persistTargets();
      sessionStorage.setItem(configKey, JSON.stringify({ endpoint, token }));
      const series = selected.map(target => ({ ...target, samples: [] }));
      const action = event.currentTarget;
      let tickRunning = false;
      action.textContent = 'Остановить';
      const tick = async () => {
        if (!pingDialog || tickRunning) return;
        tickRunning = true;
        const controllers = series.map(() => new AbortController());
        pingControllers = controllers;
        const results = await Promise.all(series.map(async (item, index) => {
          try {
            const result = await pingOnce(endpoint, token, item, controllers[index].signal);
            return result.ok && Number.isFinite(result.latencyMs) ? { ms: result.latencyMs } : { ms: null };
          } catch (error) {
            if (error.name !== 'AbortError') panel.querySelector('.wtu-ping-status').textContent = `Ошибка: ${error.message}`;
            return { ms: null };
          }
        }));
        tickRunning = false;
        if (!pingDialog) return;
        pingControllers = [];
        results.forEach((result, index) => {
          series[index].samples.push(result);
          if (series[index].samples.length > maxSamples) series[index].samples.shift();
        });
        renderPingStats(panel, series, 'Диагностика выполняется. Закройте окно, чтобы остановить.');
      };
      action.addEventListener('click', close, { once: true });
      pingTimer = -1;
      await tick();
      if (pingDialog) pingTimer = setInterval(tick, 2500);
    });
  }

  function scan() {
    for (const header of document.querySelectorAll('.msgbboxClass_header')) {
      const close = header.querySelector('.msgboxClass_close');
      if (!close || !header.closest('.msgbboxClass')?.querySelector('[id="userSearchContainer"]')) continue;
      const dialog = header.closest('.msgbboxClass');
      let button = dialog.querySelector(':scope > .wtu-refresh');
      if (!button) {
        button = document.createElement('button');
        button.className = 'wtu-refresh'; button.type = 'button'; button.textContent = '↻';
        button.setAttribute('aria-label', 'Обновить активную карточку');
        button.addEventListener('click', async () => {
          const tile = activeTile(header);
          if (!tile || busy) return;
          const id = (tile.getAttribute('onclick') || '').match(/^\s*loadSearchDNum\s*\(\s*(['"])([^'"]+)\1\s*\)\s*;?\s*$/)?.[2];
          if (!id || typeof window.loadSearchDNum !== 'function') return;
          const tabId = dialog.querySelector('.cardTabSelected')?.id;
          const extraTab = dialog.querySelector('[id="tabCom_selector"]')?.value;
          busy = true; button.disabled = true;
          try {
            await window.loadSearchDNum(id);
            if (!dialog.isConnected) return;
            const tab = [...dialog.querySelectorAll('.cardTab, .cardTabSelected')].find(node => node.id === tabId);
            if (tab && typeof window.ucardSwitchTab === 'function') window.ucardSwitchTab(tab);
            const selector = dialog.querySelector('[id="tabCom_selector"]');
            if (extraTab && selector && [...selector.options].some(option => option.value === extraTab)) {
              selector.value = extraTab;
              selector.dispatchEvent(new Event('change', { bubbles: true }));
            }
          } catch (error) {
            console.error('[WoToM Utilities] Обновление карточки:', error);
          } finally { busy = false; scan(); }
        });
        dialog.append(button);
      }
      const tile = activeTile(header);
      button.disabled = busy || !tile;
      button.title = tile ? `Обновить выбранный договор: ${tile.textContent.trim().replace(/\s+/g, ' ')}` : 'Откройте карточку и выберите договор';
      const ipNode = dialog.querySelector('.pseudolink');
      if (ipNode && !ipNode.parentElement.querySelector('.wtu-ping-button')) {
        const pingButton = document.createElement('button');
        pingButton.type = 'button'; pingButton.className = 'wtu-ping-button'; pingButton.textContent = 'Ping';
        pingButton.setAttribute('aria-label', 'Ping коммутатора и абонента');
        pingButton.addEventListener('click', () => openPing(pingButton));
        ipNode.insertAdjacentElement('afterend', pingButton);
      }
    }
  }

  window.addEventListener('pagehide', stopPing);
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 100);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  const style = document.createElement('style');
  style.textContent = `
    .msgbboxClass > .wtu-refresh { position:absolute; top:5px; right:38px; width:24px; height:24px; padding:0; margin:0; border:0; border-radius:50%; background:#1976d2; color:#fff; font-size:20px; line-height:24px; text-align:center; cursor:pointer; z-index:1; }
    .wtu-refresh:hover { background:#1565c0; }
    .wtu-refresh:disabled { opacity:.5; cursor:default; }
  `;
  document.head.append(style);
  scan();
})();
