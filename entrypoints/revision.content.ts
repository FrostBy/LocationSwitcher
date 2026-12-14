export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  main() {
    const revision = chrome.runtime.sendMessage({ action: 'revision' })
      .then(result => result.value).catch(() => null);
    chrome.runtime.onMessage.addListener((message, _, respond) => {
      if (message.action !== 'revision') return;
      void revision.then(respond);
      return true;
    });
  },
});
