// Background service worker for MR NOBODY (HeyGen FSMB AI Network Pro Tools)

// Enable opening of the side panel when the extension icon is clicked
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error("Error setting side panel behavior:", error));

// Store captured video URLs per tab ID
const tabVideos = {};

function isVideoUrl(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  const hasExt = lower.includes('.mp4') || lower.includes('.webm') || lower.includes('.mov');
  return hasExt && (lower.includes('amazonaws.com') || lower.includes('heygen') || lower.includes('cloudfront.net'));
}

function extractFilename(url) {
  try {
    const parts = new URL(url).pathname.split('/');
    const base = parts[parts.length - 1].split('?')[0];
    return base && base.includes('.') ? base : `heygen_video_${Date.now()}.mp4`;
  } catch {
    return `heygen_video_${Date.now()}.mp4`;
  }
}

// Network monitoring listener
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!isVideoUrl(details.url) || details.tabId < 0) return;
    const tabId = details.tabId;
    if (!tabVideos[tabId]) tabVideos[tabId] = [];
    
    if (!tabVideos[tabId].some(v => v.url === details.url)) {
      const videoData = {
        url: details.url,
        filename: extractFilename(details.url),
        timestamp: new Date().toLocaleTimeString()
      };
      tabVideos[tabId].push(videoData);
      
      // Notify components (e.g. side panel) that a new video was found
      chrome.runtime.sendMessage({ 
        type: 'VIDEO_FOUND', 
        tabId, 
        data: tabVideos[tabId] 
      }).catch(() => {});
    }
  },
  {
    urls: [
      'https://*.amazonaws.com/*',
      'https://*.heygen.ai/*',
      'https://*.cloudfront.net/*'
    ],
    types: ['media', 'xmlhttprequest', 'other']
  }
);

// Clear videos when a tab starts loading a new URL
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    delete tabVideos[tabId];
  }
});

// Handle requests and actions from panel.js
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'DOWNLOAD_VIDEO') {
    chrome.downloads.download({
      url: msg.url,
      filename: msg.filename || `heygen_video_${Date.now()}.mp4`,
      saveAs: false,
      conflictAction: 'uniquify'
    }, (downloadId) => {
      if (chrome.runtime.lastError) {
        sendResponse({ success: false, error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ success: true, downloadId });
      }
    });
    return true; // Keep message channel open for asynchronous response
  }

  if (msg.type === 'GET_VIDEOS') {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      const activeTabId = tabs[0]?.id;
      sendResponse({ videos: tabVideos[activeTabId] || [] });
    });
    return true;
  }

  if (msg.type === 'CLEAR_VIDEOS') {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      const activeTabId = tabs[0]?.id;
      if (activeTabId) {
        delete tabVideos[activeTabId];
      }
      sendResponse({ ok: true });
    });
    return true;
  }
});