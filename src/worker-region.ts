import { installRegion } from './region';

export function installWorkerRegion(settings: Parameters<typeof installRegion>[0]) {
  if (typeof Worker !== 'function') return;
  const setup = `(${installRegion.toString()})(${JSON.stringify(settings)});\n`;
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  const sources = new Map<string, Blob>();
  const javascript = { type: 'text/javascript' };
  // WHATWG MIME Sniffing, JavaScript MIME type essences (including legacy aliases).
  const scriptType = /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i;
  let moduleSetup: string | undefined;

  // A page can revoke its blob URL immediately after new Worker returns.
  URL.createObjectURL = source => {
    const url = create(source);
    if (source instanceof Blob && (!source.type || scriptType.test(source.type.split(';', 1)[0]!.trim()))) {
      sources.set(url, source);
    }
    return url;
  };
  URL.revokeObjectURL = url => {
    sources.delete(String(url));
    revoke(url);
  };

  globalThis.Worker = new Proxy(Worker, {
    construct(target, args, ctor) {
      const [input, options] = args;
      if (typeof input !== 'string' && !(input instanceof URL)) return Reflect.construct(target, args, ctor);
      // Wrapping a network worker would discard its response CSP in favor of the page's.
      const source = sources.get(String(input));
      if (!source) return Reflect.construct(target, args, ctor);

      let parts: BlobPart[];
      if (options?.type === 'module') {
        // Static dependencies run in order, before module code can receive messages.
        moduleSetup ??= create(new Blob([setup], javascript));
        parts = [`import ${JSON.stringify(moduleSetup)};\n`, source];
      } else {
        // Prefixing the body would invalidate the script's 'use strict' directive.
        const copy = create(source.type ? source : new Blob([source], javascript));
        const path = JSON.stringify(copy);
        parts = [setup, `try { importScripts(${path}); } finally { URL.revokeObjectURL(${path}); }`];
        // The worker may be terminated or blocked before its first instruction.
        setTimeout(() => revoke(copy), 60_000);
      }

      const wrapper = create(new Blob(parts, javascript));
      try {
        return Reflect.construct(target, [wrapper, options], ctor);
      } finally {
        revoke(wrapper);
      }
    },
  });
}
