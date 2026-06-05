// Content script for MR NOBODY (HeyGen FSMB AI Network Pro Tools)

let stopped = false;
let running = false;
let _watchdogTimer = null;
let _watchdogAttempts = 0;
let _lastRenderClickTime = 0;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function sendStatus(text, level = 'active') {
  chrome.runtime.sendMessage({ type: 'STATUS', text, level }).catch(() => {});
}

function sendError(text) {
  chrome.runtime.sendMessage({ type: 'ERROR', text }).catch(() => {});
}

function sendProgress(percent) {
  chrome.runtime.sendMessage({ type: 'PROGRESS', percent }).catch(() => {});
}

// ─── DOM Query Helpers ───────────────────────────────────────────────────────

function getPM() {
  return document.querySelector('.tiptap.ProseMirror[contenteditable="true"]') || 
         document.querySelector('.ProseMirror[contenteditable="true"]');
}

// Get all scenes in HeyGen editor
function getScriptScenes() {
  const pm = getPM();
  if (!pm) return [];
  return Array.from(pm.querySelectorAll('[data-scene-id]')).filter(el => 
    el.querySelector('span[data-node-view-content-react]')
  );
}

function getContentSpan(el) {
  return el.querySelector('span[data-node-view-content-react]');
}

// Simulates user interaction events on elements (pointer + mouse)
function clickEl(el) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove',
   'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
    el.dispatchEvent(new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: cx,
      clientY: cy,
      buttons: type.includes('down') ? 1 : 0
    }));
  });
}

async function waitFor(fn, timeout = 8000, interval = 150) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const r = fn();
    if (r) return r;
    await sleep(interval);
  }
  return null;
}

// ─── Script Injection (TipTap/ProseMirror selection + execCommand) ───────────

async function injectText(sceneEl, text) {
  const pm = getPM();
  const span = getContentSpan(sceneEl);
  if (!pm || !span) return false;
  
  sceneEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  await sleep(200);
  pm.focus();
  await sleep(80);
  
  const rect = span.getBoundingClientRect();
  ['mousedown', 'mouseup', 'click'].forEach(t =>
    span.dispatchEvent(new MouseEvent(t, {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + 4,
      clientY: rect.top + 4
    }))
  );
  await sleep(150);
  
  const range = document.createRange();
  range.selectNodeContents(span);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  await sleep(80);
  
  document.execCommand('insertText', false, text);
  await sleep(200);
  pm.blur();
  await sleep(80);
  return true;
}

// ─── Avatar Panel Interactors ───────────────────────────────────────────────

async function clickAvatarToOpenPanel() {
  const avatarEl =
    document.querySelector('[data-element-id] video') ||
    document.querySelector('.css-1pbmfcm video') ||
    document.querySelector('[data-element-id] img[src*="talking_photo"]') ||
    document.querySelector('[data-element-id] img[src*="heygen"]');
  if (avatarEl) {
    const parent = avatarEl.closest('[data-element-id]') || avatarEl.parentElement;
    clickEl(parent || avatarEl);
    return;
  }
  const items = Array.from(document.querySelectorAll('.element-item, [data-element-id]'))
    .filter(el => !el.getAttribute('data-element-bg'));
  if (items.length > 0) clickEl(items[0]);
}

function getToolbarPanel() {
  return document.querySelector('[data-nux-target="toolbar-overlay"]');
}

function findPanelPlayBtn(panel) {
  if (!panel) return null;
  const rows = panel.querySelectorAll('.tw-flex.tw-flex-row, .tw-relative.tw-flex.tw-flex-row');
  for (const row of rows) {
    const hasVolume = !!row.querySelector('use[href="#volume"]');
    const playBtn = row.querySelector('button svg use[href="#play-s"]')?.closest('button');
    const hasTimestamp = Array.from(row.querySelectorAll('span')).some(s => /^\d{2}:\d{2}$/.test(s.textContent.trim()));
    if ((hasVolume || hasTimestamp) && playBtn) return playBtn;
  }
  const borderRow = panel.querySelector('.tw-border-b.tw-border-line');
  if (borderRow) {
    const btn = borderRow.querySelector('button svg use[href="#play-s"]')?.closest('button');
    if (btn) return btn;
  }
  return null;
}

function findPanelPauseBtn(panel) {
  if (!panel) return null;
  return panel.querySelector('button svg use[href="#pause"]')?.closest('button') || null;
}

function findPanelRenderBtn(panel) {
  if (!panel) return null;
  return Array.from(panel.querySelectorAll('button')).find(b => {
    const text = b.textContent.trim().toLowerCase();
    return text.includes('render scene') || text.includes('render') || text.includes('submit') || text.includes('export');
  });
}

function isClickable(btn) {
  return btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
}

function closePanel(panel) {
  if (!panel) return;
  const closeSvg = panel.querySelector('svg use[href="#close"]');
  if (closeSvg) {
    const svgEl = closeSvg.closest('svg');
    if (svgEl) clickEl(svgEl);
    return;
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
}

function snapshotVideoUrls() {
  const urls = new Set();
  document.querySelectorAll('video').forEach(v => {
    const src = v.getAttribute('src') || v.currentSrc || v.src;
    if (src) urls.add(src);
  });
  return urls;
}

// ─── Watchdog Monitor & Retry Logic ──────────────────────────────────────────

async function checkAndRetryRender(beforeUrls) {
  const btns = Array.from(document.querySelectorAll('button,[role="button"]'));

  // 1. Check if rendering/processing is actively happening
  const isRendering = btns.some(b =>
    (b.disabled || b.getAttribute('aria-disabled') === 'true') &&
    (b.textContent.includes('Rendering') ||
     b.textContent.includes('Processing') ||
     b.textContent.includes('Generating') ||
     b.textContent.includes('Exporting'))
  );
  
  if (isRendering) {
    console.log('[HeyGen Watchdog] ✅ Rendering OK');
    sendStatus('Video generating on HeyGen servers...', 'active');
    
    const allText = document.body.innerText;
    const percentMatch = allText.match(/(\d{1,3})\s*%/);
    if (percentMatch) {
      const percent = parseInt(percentMatch[1]);
      if (percent > 0 && percent <= 100) {
        sendProgress(percent);
      }
    }
    return;
  }

  // 2. Check if render is complete or a new S3 video URL is present in the DOM
  const isDone = btns.some(b =>
    b.textContent.includes('Scene Rendered') ||
    b.textContent.includes('Scene rendered') ||
    b.textContent.includes('Rendered') ||
    b.textContent.includes('Complete')
  );

  const currentVideos = Array.from(snapshotVideoUrls());
  const newVideo = currentVideos.find(url => !beforeUrls.has(url));

  if (isDone || newVideo) {
    console.log('[HeyGen Watchdog] ✅ Render complete!');
    stopRenderWatchdog();
    running = false;
    sendProgress(100);
    sendStatus('Process completed successfully!', 'success');
    
    const targetUrl = newVideo || (currentVideos.length > 0 ? currentVideos[0] : null);
    if (targetUrl) {
      chrome.runtime.sendMessage({ type: 'VIDEO_READY', url: targetUrl }).catch(() => {});
    } else {
      await tryGrabVideoAndNotify(beforeUrls);
    }
    return;
  }

  // 3. If Render Scene button is clickable again (render canceled/errored), retry clicking it
  const renderBtn = btns.find(b =>
    !b.disabled &&
    b.getAttribute('aria-disabled') !== 'true' &&
    (b.textContent.trim() === 'Render Scene' ||
     b.textContent.trim() === 'Render' ||
     b.textContent.trim() === 'Submit')
  );
  
  if (renderBtn) {
    const elapsed = Date.now() - _lastRenderClickTime;
    if (elapsed > 30000) { // 30 seconds cooldown to prevent rapid/multiple duplicate clicks
      console.log(`[HeyGen Watchdog] ⚠ Retry #${_watchdogAttempts} — clicking Render`);
      sendStatus(`Process cancel ho gaya tha, Retrying... (Attempt #${_watchdogAttempts})`, 'active');
      clickEl(renderBtn);
      _lastRenderClickTime = Date.now();
      await sleep(800);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
      chrome.runtime.sendMessage({ type: 'RENDER_RETRIED', attempt: _watchdogAttempts }).catch(() => {});
    } else {
      console.log(`[HeyGen Watchdog] Render button is clickable but within cooldown: ${Math.round(elapsed / 1000)}s elapsed`);
    }
    return;
  }

  console.log(`[HeyGen Watchdog] ⏳ Attempt ${_watchdogAttempts} — waiting`);
}

function startRenderWatchdog(beforeUrls) {
  stopRenderWatchdog();
  _watchdogAttempts = 0;
  console.log('[HeyGen Watchdog] Started — checking every 3s');
  _watchdogTimer = setInterval(async () => {
    if (stopped) {
      stopRenderWatchdog();
      return;
    }
    _watchdogAttempts++;
    if (_watchdogAttempts > 600) { // max 30 mins (600 * 3s = 1800s)
      stopRenderWatchdog();
      running = false;
      sendError('Process timeout - 30 minutes limit exceeded');
      return;
    }
    try {
      await checkAndRetryRender(beforeUrls);
    } catch (e) {
      console.warn('[HeyGen Watchdog] Error in watchdog loop:', e.message);
    }
  }, 3000);
}

function stopRenderWatchdog() {
  if (_watchdogTimer) {
    clearInterval(_watchdogTimer);
    _watchdogTimer = null;
  }
  _watchdogAttempts = 0;
}

async function tryGrabVideoAndNotify(beforeUrls) {
  for (let i = 0; i < 8; i++) {
    await sleep(1000);
    const current = Array.from(snapshotVideoUrls());
    const newVid = current.find(url => !beforeUrls.has(url));
    if (newVid) {
      chrome.runtime.sendMessage({ type: 'VIDEO_READY', url: newVid }).catch(() => {});
      return;
    }
  }
}

// ─── Main Automation Controller ──────────────────────────────────────────────

async function startAutomation(scriptText) {
  stopped = false;
  running = true;
  sendStatus('Automation shuru ho rahi hai...');

  try {
    const scenes = getScriptScenes();
    if (!scenes.length) {
      throw new Error('No scene found in editor. Please open a project/template first.');
    }

    // Step 1: Inject text into the first scene
    sendStatus('Script inject kar raha hun...');
    const ok = await injectText(scenes[0], scriptText);
    if (!ok) {
      throw new Error('Could not inject text into the editor.');
    }
    sendStatus('Script successfully inject ho gayi!', 'active');
    await sleep(600);

    if (stopped) return;

    // Step 2: Click the avatar to open right-side panel
    sendStatus('Avatar panel open kar raha hun...');
    await clickAvatarToOpenPanel();
    await sleep(1200);

    if (stopped) return;

    const panel = await waitFor(getToolbarPanel, 5000);
    if (!panel) {
      throw new Error('Avatar properties panel (right panel) did not open.');
    }

    // Step 3 & 4: Find and trigger Render button inside side panel
    let renderBtn = findPanelRenderBtn(panel);
    if (renderBtn && isClickable(renderBtn)) {
      sendStatus('Render button already active, proceeding immediately...');
    } else {
      // Button not active yet, play audio preview to activate it
      sendStatus('Preview audio play kar raha hun...');
      const playBtn = await waitFor(() => findPanelPlayBtn(panel), 5000);
      if (playBtn) {
        clickEl(playBtn);
        // Wait up to 10 seconds for the button to become clickable
        const checkEnd = Date.now() + 10000;
        while (Date.now() < checkEnd) {
          renderBtn = findPanelRenderBtn(panel);
          if (renderBtn && isClickable(renderBtn)) {
            break;
          }
          await sleep(200);
        }
        
        // Pause audio preview
        const pauseBtn = findPanelPauseBtn(panel);
        if (pauseBtn) clickEl(pauseBtn);
        await sleep(200);
      }
    }

    renderBtn = findPanelRenderBtn(panel);
    if (!renderBtn) {
      throw new Error('Export button not found inside the side panel.');
    }
    if (!isClickable(renderBtn)) {
      throw new Error('Export button is disabled inside the side panel.');
    }

    sendStatus('Render Scene button click kar raha hun...');
    const beforeUrls = snapshotVideoUrls();
    clickEl(renderBtn);
    _lastRenderClickTime = Date.now();
    await sleep(600);
    closePanel(panel);

    if (stopped) return;

    // Step 5: Start watchdog for checking rendering state
    sendStatus('Watchdog started - waiting for download link...');
    startRenderWatchdog(beforeUrls);

  } catch (err) {
    running = false;
    sendError('Error: ' + err.message);
  }
}

// ─── Messaging Bridge ────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'START_AUTOMATION') {
    startAutomation(msg.script);
    sendResponse({ ok: true });
    return true;
  }
  
  if (msg.type === 'STOP') {
    stopped = true;
    running = false;
    stopRenderWatchdog();
    sendStatus('Automation stopped by user.', 'active');
    sendResponse({ ok: true });
    return true;
  }
  
  if (msg.type === 'PING') {
    sendResponse({ ok: true, scenes: getScriptScenes().length, running: running });
    return true;
  }

  if (msg.type === 'SCAN_VIDEOS') {
    const before = new Set(msg.beforeUrls || []);
    const found = [];
    document.querySelectorAll('video').forEach(v => {
      const src = v.getAttribute('src') || v.currentSrc || v.src;
      if (!src) return;
      const lower = src.toLowerCase();
      if ((lower.includes('.mp4') || lower.includes('.webm') || lower.includes('.mov')) &&
         (lower.includes('amazonaws.com') || lower.includes('heygen') || lower.includes('cloudfront'))) {
        let filename = 'heygen-video.mp4';
        try { 
          const p = new URL(src).pathname.split('/'); 
          filename = p[p.length - 1].split('?')[0] || filename; 
        } catch (_) {}
        found.push({ url: src, filename, isNew: !before.has(src) });
      }
    });
    found.sort((a, b) => (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0));
    sendResponse({ videos: found });
    return true;
  }

  if (msg.type === 'CHECK_RENDER') {
    const btns = Array.from(document.querySelectorAll('button'));
    const isRendering = btns.some(b => b.disabled && b.textContent.includes('Rendering'));
    const isDone = btns.some(b => b.textContent.includes('Scene Rendered') || b.textContent.includes('Scene rendered'));
    sendResponse({ isRendering, isDone });
    return true;
  }
});

// Notify that the content script is loaded & active
sendStatus('HeyGen page detect ho gayi - Ready!', 'success');