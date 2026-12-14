export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  world: 'MAIN',
  runAt: 'document_start',
  allFrames: true,
  matchOriginAsFallback: true,
  main() {
    if (!navigator.geolocation) return;
    let next = 0;
    const pending = new Map<number, {
      success: PositionCallback; failure?: PositionErrorCallback | null; watch: boolean;
    }>();
    const dispatch = window.dispatchEvent.bind(window);
    const Event = CustomEvent;
    function send(detail: object) {
      dispatch(new Event('location-switcher:query', { detail: JSON.stringify(detail) }));
    }
    // Apply Web IDL [Clamp] before JSON can turn Infinity into null.
    function milliseconds(value?: number) {
      if (value === undefined) return;
      const bounded = Math.min(0xffffffff, Math.max(0, +value || 0));
      const lower = Math.floor(bounded);
      return bounded - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(bounded);
    }
    function start(watch: boolean, success: PositionCallback, failure?: PositionErrorCallback | null, options?: PositionOptions) {
      if (typeof success !== 'function') throw new TypeError('Position callback required');
      const id = ++next;
      const clean = options && {
        enableHighAccuracy: !!options.enableHighAccuracy,
        maximumAge: milliseconds(options.maximumAge),
        timeout: milliseconds(options.timeout),
      };
      pending.set(id, { success, failure, watch });
      send({ id, watch, options: clean });
      return id;
    }
    window.addEventListener('location-switcher:result', event => {
      event.stopImmediatePropagation();
      const { id, position, error } = JSON.parse((event as CustomEvent).detail);
      const entry = pending.get(id);
      if (!entry) return;
      if (!entry.watch || error?.code === 1) pending.delete(id);
      if (error) {
        entry.failure?.(error);
        return;
      }
      const { coords, timestamp } = position;
      if (typeof globalThis.GeolocationCoordinates?.prototype.toJSON === 'function') {
        const fields = { ...coords };
        Object.defineProperty(coords, 'toJSON', { value: () => ({ ...fields }) });
      }
      if (typeof globalThis.GeolocationPosition?.prototype.toJSON === 'function') {
        Object.defineProperty(position, 'toJSON', { value: () => ({ coords, timestamp }) });
      }
      entry.success(position);
    }, true);

    const methods: Geolocation = {
      getCurrentPosition(success, failure, options) { start(false, success, failure, options); },
      watchPosition(success, failure, options) { return start(true, success, failure, options); },
      clearWatch(id) {
        if (pending.get(id)?.watch) {
          pending.delete(id);
          send({ id, cancel: true });
        }
      },
    };
    Object.assign(Geolocation.prototype, methods);
  },
});
