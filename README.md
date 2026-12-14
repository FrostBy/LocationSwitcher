# Location Switcher

**English** | [Русский](README.ru.md)

Give a weather site a fixed location in Warsaw, share an approximate position with a local directory and leave your maps app on your real location. Location Switcher lets you use all three profiles at once in Chrome. Each profile can also set languages, regional formats, a time zone and an optional HTTP or HTTPS proxy.

![Sites, subdomain rules and assigned profiles](docs/images/sites-en.png)

<details>
<summary>Profiles, privacy levels and the toolbar popup</summary>

![Built-in profiles and saved locations](docs/images/profiles-en.png)

![Preview of a protection radius and the expected spread of positions](docs/images/levels-en.png)

![Location Switcher controls for the current site](docs/images/popup-en.png)

</details>

## Install in Chrome

1. Download the extension ZIP from [Releases](https://github.com/FrostBy/LocationSwitcher/releases) and extract it to a folder you can keep. GitHub's source archive requires a build.
2. In Chrome 130 or later, open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`. Pin Location Switcher to the toolbar for quick access.

To update, replace the files in the same folder and reload the existing extension. Removing it can erase your local profiles and rules.

Upgrading from 0.1.0 keeps explicit bypasses as **No overrides**. In the first mode, an unchecked entry with an active profile assignment becomes a checked exception so it continues using that profile. Review the list after upgrading.

## Choose a location

Location Switcher starts with **Real** as the default. Open **Settings → Profiles** from the toolbar to change the default or create a named location. The interface language selector switches between English, Russian and automatic detection without changing what sites see.

| Profile | What a site receives |
| --- | --- |
| Real | The position and permission behavior Chrome normally provides. |
| Low, Medium, High | A randomly displaced position if the site has location permission. Edit the radius and cache time in each profile. |
| Fixed location | The point you enter, find by address or choose on the map. A site can read this point without a Chrome location prompt. |

In an approximate profile, **Show preview** starts with a landmark in Warsaw. Drag the marker or change the radius to see the effect. Red shows the protection radius. Blue encloses 95% of random displacements. A result can fall outside either circle. The same origin reuses its approximate point for the configured interval. Set the cache to zero to disable reuse, or use **Reset cache** to clear all three levels.

The **Real** preview shows your device position and the accuracy reported by Chrome. The editor reads your position only when you click the location button and discards it when you close the preview.

## Apply a profile to a site

Open the toolbar popup to toggle the current site's rule and choose its profile. Reload the page after changing its settings.

Expand **What the site sees** to read the page's languages, number format locale and time zone. The popup also shows the location and proxy configured for that site. It does not request coordinates or check your IP.

Under **Sites**, each mode keeps a separate list. Adding a site checks its rule immediately. Both lists share the saved profile assignments.

- **Everywhere except checked sites** applies the named default profile. A checked exception uses its selected profile or **No overrides**. Unchecking the exception restores the default without deleting the selection.
- **Only on checked sites** applies a matching profile or the default to checked sites. Unchecked and unlisted sites keep browser settings and their original network route.

| Rule | Matches |
| --- | --- |
| `example.com` | The domain and its `www.example.com` alias |
| `*.example.com` | Subdomains at any depth, excluding the domain itself |
| `*.com` | The entire domain zone |

An exact match wins. For a `www` host, the domain without that prefix comes next. Then the most specific wildcard wins. If no assignment matches, Location Switcher uses the default profile. Enter `www.example.com` explicitly to override the parent. Pasting a web URL when adding a site strips the leading `www.`. Search for a hostname to see which rule wins, or enter `com` to find the zone alone.

Unchecking an entry takes precedence over broader list rules. **Remove from list** restores list inheritance and keeps the assignment. Open the profile's site list to clear its assignment separately.

## Privacy and limits

- Profiles and rules stay in this Chrome profile. Opening a map shares the viewed area with OpenFreeMap. Searching sends your query to Photon by komoot. Both services see your IP. Manual coordinates work without either request.
- Chrome asks for HTTP and HTTPS site access, geolocation and proxy control at installation. Site access lets the extension apply profiles before page scripts run. Chrome restricts some pages and frames.
- **Changing coordinates alone leaves your public IP unchanged.** Proxy rules apply to each request's destination, including third-party hosts. Chrome requests extra permissions for connection errors and authentication when you save a proxy.
- Missing or invalid settings block location requests. Confirming a reset deletes profiles, rules and credentials and restores Real. Sites with prior permission may then receive your device location.

<details>
<summary>Proxy routing and web worker limits</summary>

Use your own proxy. Prefer HTTPS because HTTP can expose credentials in transit. Credentials are encrypted locally with AES-GCM. The key stays in extension IndexedDB. A compromised browser profile can still use the key. If the key is lost, enter the credentials again.

Location Switcher takes proxy control only for active routes. Partial routing requires Chrome to report a known direct connection so other traffic can keep its route. If a configured proxy fails while the extension controls the route, there is no direct fallback. This does not cover browser startup, loss of proxy control or traffic outside Chrome.

During testing, the first request through an authenticated HTTPS proxy failed once after a browser restart. The failure did not recur in three repeat runs. Check the proxy connection before relying on it after startup.

**Paranoid mode** is off by default. It applies regional settings to dedicated workers created from JavaScript blobs in the current document. HTTP(S) workers retain their own security policies and browser defaults. Shared, service and nested workers and blobs created elsewhere may also expose browser defaults. If a site's security policy blocks worker startup, disable the mode and reload.

</details>

See [Privacy and permissions](PRIVACY.md) for details.

## Development

Use Node.js 26 and pnpm 12.29.0. The browser tests use isolated Chromium profiles. The proxy tests need OpenSSL for temporary TLS certificates.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build:dev
pnpm build
pnpm test
pnpm exec playwright install chromium --no-shell
node --test "tests/*.browser.mjs"
```

Use `pnpm dev` for development, load `.output/chrome-mv3/` to inspect the production build or run `pnpm zip` to package it.

<details>
<summary>Windows cold-start tests</summary>

Run these separately in PowerShell with a visible desktop. The tests use the folder picker to install the extension in temporary profiles. They check two sites over 20 headless restarts and the first requests through authenticated HTTP and HTTPS proxies.

```powershell
$env:LOCATION_SWITCHER_RESTART = '1'
try { node --test --test-concurrency=1 tests/runtime.browser.mjs tests/proxy-startup.browser.mjs } finally { Remove-Item Env:LOCATION_SWITCHER_RESTART }
```

</details>

## Credits and license

The fixed location, privacy levels and reuse of approximate positions were inspired by [Location Guard](https://github.com/chatziko/location-guard) by Kostas Chatzikokolakis and contributors and [Location Guard V3](https://github.com/mrfanii/Location-Guard-V3) maintained by Milad Fani. Location Switcher is an independent implementation.

[MIT license](LICENSE) · [Third-party notices](public/THIRD-PARTY-NOTICES.md)
