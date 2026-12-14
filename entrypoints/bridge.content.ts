export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  allFrames: true,
  matchOriginAsFallback: true,
  main() {
    async function request(action: string, data = {}) {
      const result = await chrome.runtime.sendMessage({ action, ...data });
      if (result.error) throw new Error(result.error);
      return result.value;
    }

    async function positionMode() {
      const mode = await request('position');
      if (!['real', 'fixed', 'low', 'medium', 'high'].includes(mode?.kind)) {
        throw new Error('Position unavailable');
      }
      return mode;
    }

    const revision = request('revision').catch(() => null);
    chrome.runtime.onMessage.addListener((message, _, respond) => {
      if (message.action !== 'revision') return;
      void revision.then(respond);
      return true;
    });

    const active = new Map<number, { native?: number }>();
    window.addEventListener('location-switcher:query', event => {
      const { id, watch, options, cancel } = JSON.parse((event as CustomEvent).detail);
      if (!Number.isSafeInteger(id)) return;
      if (cancel) {
        const handle = active.get(id)?.native;
        if (handle !== undefined) navigator.geolocation.clearWatch(handle);
        active.delete(id);
        return;
      }
      if (active.has(id)) return;
      const entry: { native?: number } = {};
      active.set(id, entry);
      function reply(data: object, done = !watch) {
        if (active.get(id) !== entry) return;
        if (done) active.delete(id);
        window.dispatchEvent(new CustomEvent('location-switcher:result', {
          detail: JSON.stringify({ id, ...data }),
        }));
      }
      function fail(error?: GeolocationPositionError) {
        const code = error?.code ?? 2;
        reply({ error: {
          code, message: error?.message ?? 'Position unavailable',
          PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3,
        } }, !watch || code === 1);
      }
      function deliver(coords: Partial<GeolocationCoordinates>, timestamp = Date.now()) {
        reply({ position: { coords: {
          altitude: null, altitudeAccuracy: null, heading: null, speed: null, ...coords,
        }, timestamp } });
      }
      async function run() {
        const mode = await positionMode();
        if (active.get(id) !== entry) return;
        if (mode.kind === 'fixed') {
          deliver({ latitude: mode.latitude, longitude: mode.longitude, accuracy: 10 });
          return;
        }
        const update = async (position: GeolocationPosition) => {
          // A permission prompt or live watch can outlast the assignment that started it.
          const current = await positionMode();
          if (active.get(id) !== entry) return;
          if (current.kind === 'fixed') {
            if (entry.native !== undefined) navigator.geolocation.clearWatch(entry.native);
            deliver({ latitude: current.latitude, longitude: current.longitude, accuracy: 10 });
            return;
          }
          const { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } = position.coords;
          if (current.kind === 'real' && mode.kind === 'real') {
            deliver({ latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed }, position.timestamp);
          } else {
            deliver(await request('noise', { latitude, longitude }));
          }
        };
        const notify = (position: GeolocationPosition) => void update(position).catch(() => fail());
        if (watch) entry.native = navigator.geolocation.watchPosition(notify, fail, options);
        else navigator.geolocation.getCurrentPosition(notify, fail, options);
      }
      void run().catch(() => fail());
    }, true);
  },
});
