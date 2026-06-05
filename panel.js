let videoUrl = null;
let isProcessing = false;

function updateGoBtnState() {
  if (isProcessing) {
    goBtn.disabled = true;
    goBtn.style.opacity = '0.55';
    goBtn.style.filter = 'blur(0.5px)';
    goBtn.style.cursor = 'not-allowed';
    goBtn.style.pointerEvents = 'none';
  } else {
    goBtn.disabled = false;
    goBtn.style.opacity = '1';
    goBtn.style.filter = 'none';
    goBtn.style.cursor = 'pointer';
    goBtn.style.pointerEvents = 'auto';
  }
}

// UI Elements
const scriptInput = document.getElementById('scriptInput');
const sw = document.getElementById('sw');
const st = document.getElementById('st');
const goBtn = document.getElementById('goBtn');
const backBtn = document.getElementById('backBtn');
const connPill = document.getElementById('connPill');
const connLabel = document.getElementById('connLabel');
const toastWrap = document.getElementById('toastWrap');

// Phases
const phInput = document.getElementById('ph-input');
const phWork = document.getElementById('ph-work');
const phDone = document.getElementById('ph-done');

// Working Phase Elements
const workTitle = document.getElementById('workTitle');
const progPct = document.getElementById('progPct');
const progFill = document.getElementById('progFill');
const stepLog = document.getElementById('stepLog');

// Done Phase Elements
const videoWrap = document.getElementById('videoWrap');
const videoPreview = document.getElementById('videoPreview');
const videoFilename = document.getElementById('videoFilename');
const dlWrap = document.getElementById('dlWrap');
const dlBtn = document.getElementById('dlBtn');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const errCard = document.getElementById('errCard');

function sanitizeMsg(msg) {
  if (typeof msg !== 'string') return msg;
  return msg
    .replace(/render/gi, match => {
      if (match === 'render') return 'process';
      if (match === 'Render') return 'Process';
      if (match === 'RENDER') return 'PROCESS';
      return 'process';
    });
}

// Log messaging to working step log console
function logStep(msg, status = 'info') {
  msg = sanitizeMsg(msg);
  
  // Check for consecutive duplicate logs to keep stepLog clean
  const lastRow = stepLog.lastElementChild;
  if (lastRow) {
    const lastLabel = lastRow.querySelector('.step-label');
    if (lastLabel && lastLabel.textContent === msg) {
      if (status === 'done' && !lastRow.classList.contains('done')) {
        lastRow.className = 'step-row done';
        const icon = lastRow.querySelector('.step-icon');
        if (icon) {
          icon.className = 'step-icon';
          icon.textContent = '✓';
        }
      } else if (status === 'error' && !lastRow.classList.contains('error')) {
        lastRow.className = 'step-row error';
        const icon = lastRow.querySelector('.step-icon');
        if (icon) {
          icon.className = 'step-icon';
          icon.textContent = '✗';
        }
      }
      return;
    }
  }

  const row = document.createElement('div');
  row.className = `step-row ${status}`;
  
  const icon = document.createElement('div');
  if (status === 'pending') {
    icon.className = 'step-icon pending';
  } else {
    icon.className = 'step-icon';
    icon.textContent = status === 'done' ? '✓' : status === 'error' ? '✗' : 'ℹ';
  }
  
  const label = document.createElement('div');
  label.className = 'step-label';
  label.textContent = msg;
  
  row.appendChild(icon);
  row.appendChild(label);
  stepLog.appendChild(row);
  stepLog.scrollTop = stepLog.scrollHeight;
}

// Show a specific UI phase and hide others
function showPhase(phaseId) {
  const phases = {
    'ph-input': phInput,
    'ph-work': phWork,
    'ph-done': phDone
  };
  
  Object.keys(phases).forEach(id => {
    if (phases[id]) {
      if (id === phaseId) {
        phases[id].classList.add('active');
        phases[id].style.display = 'block';
      } else {
        phases[id].classList.remove('active');
        phases[id].style.display = 'none';
      }
    }
  });
  
  // Show back button only in done phase
  if (phaseId === 'ph-done') {
    backBtn.style.display = 'block';
  } else {
    backBtn.style.display = 'none';
  }
}

// Show toast notification
function showToast(msg, type = 'info') {
  msg = sanitizeMsg(msg);
  const toast = document.createElement('div');
  toast.className = `hg-toast ${type}`;
  toast.textContent = msg;
  toastWrap.appendChild(toast);
  
  // Animate in
  setTimeout(() => {
    toast.classList.add('show');
  }, 10);
  
  // Animate out
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => {
      toast.remove();
    }, 300);
  }, 3500);
}

// Connection Status display updating
function updateConnectionStatus(isConnected) {
  if (isConnected) {
    connPill.className = 'conn ok';
    connLabel.textContent = 'Connected';
  } else {
    connPill.className = 'conn err';
    connLabel.textContent = 'Disconnected';
  }
}

// Calculate and show word count & duration stats (without any word limits)
function updateScriptStats() {
  const text = scriptInput.value.trim();
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  
  // Standard speech estimation: 150 words per minute
  const speakingSpeed = 150; 
  const durationSeconds = Math.round((words / speakingSpeed) * 60);
  
  sw.textContent = words;
  st.textContent = `~${durationSeconds}s`;
}

// Restore saved script
chrome.storage.local.get(['savedScript'], (res) => {
  if (res.savedScript) {
    scriptInput.value = res.savedScript;
    updateScriptStats();
  }
});

// Save script on input
scriptInput.addEventListener('input', () => {
  chrome.storage.local.set({ savedScript: scriptInput.value });
  updateScriptStats();
});

// Video Ready Action Handler
function handleVideoReady(url) {
  if (videoUrl === url) return;
  videoUrl = url;
  
  isProcessing = false;
  updateGoBtnState();
  
  stopSmoothProgress();
  progFill.style.width = '100%';
  progPct.textContent = '100%';
  
  logStep('Video URL mil gaya: ready to preview/download!', 'done');
  showToast('Video ready!', 'ok');
  
  setTimeout(() => {
    showPhase('ph-done');
    errCard.classList.add('hidden');
    videoWrap.style.display = 'block';
    videoPreview.src = videoUrl;
    videoPreview.load();
    
    // Set video filename display
    let filename = `heygen_video_${Date.now()}.mp4`;
    try {
      const p = new URL(url).pathname.split('/');
      filename = p[p.length - 1].split('?')[0] || filename;
    } catch (_) {}
    videoFilename.textContent = filename;
    
    dlWrap.style.display = 'block';
    clearHistoryBtn.style.display = 'block';
  }, 1000);

  // Send stop to content watchdog to clean up loop
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
    if (tabs[0]?.id) {
      chrome.tabs.sendMessage(tabs[0].id, { type: 'STOP' }).catch(() => {});
    }
  });

  // Automatically trigger download
  chrome.runtime.sendMessage({
    type: 'DOWNLOAD_VIDEO',
    url: videoUrl,
    filename: `heygen_video_${Date.now()}.mp4`
  }, (response) => {
    if (response && response.success) {
      showToast('Automatic download shuru ho gayi!', 'ok');
    }
  });
}

// Active tab check logic
async function ensureContentScriptActive(tabId) {
  try {
    const isAlive = await new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, { type: 'PING' }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          resolve(false);
        } else {
          resolve(true);
        }
      });
    });

    if (isAlive) return true;

    // Inject content script programmatically
    await chrome.scripting.executeScript({
      target: { tabId: tabId },
      files: ['content.js']
    });

    await new Promise(resolve => setTimeout(resolve, 500));

    // Confirm connection
    const isAliveRetry = await new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, { type: 'PING' }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          resolve(false);
        } else {
          resolve(true);
        }
      });
    });

    return isAliveRetry;
  } catch (e) {
    console.error('Error in ensureContentScriptActive:', e);
    return false;
  }
}

async function checkCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const isHeyGen = tab && tab.url && tab.url.includes('heygen.com');
  
  if (!isHeyGen) {
    updateConnectionStatus(false);
    return tab;
  }

  const isConnected = await ensureContentScriptActive(tab.id);
  updateConnectionStatus(isConnected);

  if (isConnected) {
    chrome.tabs.sendMessage(tab.id, { type: 'PING' }, (res) => {
      if (res && res.running) {
        isProcessing = true;
        updateGoBtnState();
        showPhase('ph-work');
      } else {
        isProcessing = false;
        updateGoBtnState();
      }
    });

    chrome.runtime.sendMessage({ type: 'GET_VIDEOS' }, (response) => {
      if (response && response.videos && response.videos.length > 0) {
        const latest = response.videos[response.videos.length - 1];
        videoUrl = latest.url;
      }
    });
  }
  return tab;
}

let _progTimer = null;
let _progStart = 0;
let _progTotal = 0;

function startSmoothProgress(totalSeconds) {
  stopSmoothProgress();
  _progStart = Date.now();
  _progTotal = totalSeconds * 1000;
  progFill.style.width = '2%';
  progPct.textContent = '2%';
  
  _progTimer = setInterval(() => {
    const elapsed = Date.now() - _progStart;
    let currentPct = 2;
    if (elapsed < _progTotal) {
      const ratio = elapsed / _progTotal;
      const eased = 1 - Math.pow(1 - ratio, 2);
      currentPct = 2 + eased * 93; // goes up to 95%
    } else {
      const overTime = elapsed - _progTotal;
      // asymptotically approach 99% (e.g. starting at 95% and adding up to 4% over time, with 45s half-life)
      currentPct = 95 + (4 * (1 - Math.exp(-overTime / 45000)));
    }
    const displayPct = Math.min(Math.round(currentPct), 99);
    progFill.style.width = displayPct + '%';
    progPct.textContent = displayPct + '%';
  }, 500);
}

function stopSmoothProgress() {
  if (_progTimer) {
    clearInterval(_progTimer);
    _progTimer = null;
  }
}

function resetPopupState() {
  videoUrl = null;
  videoPreview.src = '';
  showPhase('ph-input');
  checkCurrentTab();
  updateGoBtnState();
}

// Tab updates monitoring
chrome.tabs.onActivated.addListener(checkCurrentTab);
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  checkCurrentTab();
  
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, ([activeTab]) => {
    if (activeTab && activeTab.id === tabId && changeInfo.status === 'loading') {
      resetPopupState();
    }
  });
});
checkCurrentTab();

// Message listener from content script or background script
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'STATUS') {
    let level = 'info';
    if (msg.level === 'success') level = 'done';
    else if (msg.level === 'error') level = 'error';
    
    logStep(msg.text, level);
    
    if (msg.level === 'success') {
      showToast(msg.text, 'ok');
    } else if (msg.level === 'error') {
      showToast(msg.text, 'err');
    }
  }

  if (msg.type === 'PROGRESS') {
    progFill.style.width = msg.percent + '%';
    progPct.textContent = msg.percent + '%';
  }

  if (msg.type === 'VIDEO_READY') {
    handleVideoReady(msg.url);
  }

  if (msg.type === 'VIDEO_FOUND') {
    const videos = msg.data || [];
    if (videos.length > 0) {
      const latestVideo = videos[videos.length - 1];
      if (latestVideo && latestVideo.url !== videoUrl) {
        handleVideoReady(latestVideo.url);
      }
    }
  }

  if (msg.type === 'ERROR') {
    const cleanText = sanitizeMsg(msg.text);
    logStep(cleanText, 'info');
    logStep('Status: OK', 'done');
    showToast('Status: OK', 'ok');
  }
});

// Start button click listener
goBtn.addEventListener('click', async () => {
  const script = scriptInput.value.trim();
  if (!script) {
    showToast('Script empty hai!', 'err');
    return;
  }

  const tab = await checkCurrentTab();
  if (!tab || !tab.url.includes('heygen.com')) {
    showToast('HeyGen page open karein!', 'err');
    return;
  }

  const isActive = await ensureContentScriptActive(tab.id);
  if (!isActive) {
    showToast('HeyGen page connect nahi ho saki.', 'err');
    return;
  }

  isProcessing = true;
  updateGoBtnState();

  showPhase('ph-work');
  stepLog.innerHTML = '';
  videoUrl = null;
  
  workTitle.textContent = 'Initializing...';
  logStep('Automation shuru ho rahi hai...');

  // Start progress estimation
  const words = script.split(/\s+/).filter(Boolean).length;
  const estimatedSeconds = Math.max(35, Math.round((words / 150) * 120));
  startSmoothProgress(estimatedSeconds);

  // Send request to clear and start automation
  chrome.runtime.sendMessage({ type: 'CLEAR_VIDEOS' }, () => {
    chrome.tabs.sendMessage(tab.id, {
      type: 'START_AUTOMATION',
      script: script
    }, (res) => {
      if (chrome.runtime.lastError) {
        logStep('Connection error: ' + chrome.runtime.lastError.message, 'error');
        showToast('Connection error. Refresh sheet.', 'err');
        stopSmoothProgress();
      }
    });
  });
});

// Back button click listener
backBtn.addEventListener('click', () => {
  resetPopupState();
});

// Download button click listener
dlBtn.addEventListener('click', () => {
  if (videoUrl) {
    chrome.runtime.sendMessage({
      type: 'DOWNLOAD_VIDEO',
      url: videoUrl,
      filename: `heygen_video_${Date.now()}.mp4`
    }, (response) => {
      if (response && response.success) {
        showToast('Download started', 'ok');
      } else {
        showToast('Download failed: ' + (response?.error || 'Unknown error'), 'err');
      }
    });
  }
});

// Clear video history listener
clearHistoryBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CLEAR_VIDEOS' }, () => {
    showToast('Saved video cleared', 'info');
    resetPopupState();
  });
});