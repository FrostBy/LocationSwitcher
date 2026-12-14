# Location Switcher privacy and permissions

Version 0.1.3

Location Switcher has no account system, analytics endpoint or hosted sync service. Your profiles and site rules stay in your Chrome profile. Websites, map services and a proxy you configure can receive information as described below.

## What websites can see

- **Real** is the initial default. Real and bypassed pages keep Chrome's native geolocation methods. A site with an existing grant can receive your device location without another prompt. Reload these pages after enabling protection. Until then, they retain native access.
- **Fixed** gives a matching site the coordinates you saved, without requesting your device position or asking for site location permission. Choose a point you are comfortable sharing.
- **Low, Medium and High** require site permission. The extension processes the device coordinates locally and returns a randomly displaced point. The radius controls the strength of the displacement. It does not guarantee a minimum or maximum distance from your location.

Profiles can also change the languages, regional format and time zone a page sees. Restricted frames and some workers can still expose browser defaults. Changing location or regional settings alone leaves your public IP unchanged.

Opening the toolbar popup reads the current tab's address to match its hostname to your rules. Expanding **What the site sees** reads the hostname, languages, number format locale and time zone from the top-level page. It does not read page content, request coordinates or contact an IP lookup service. The location and proxy shown below those readings come from your settings.

## Local data

Chrome extension storage holds profile names, fixed coordinates, selected address labels, regional preferences, site rules, proxy endpoints and interface settings. Only saved proxy usernames and passwords are encrypted by the extension. It uses AES-GCM with a non-exportable key in local IndexedDB. This cannot protect credentials if someone controls your browser profile.

Session storage holds proxy error details and, when reuse is enabled, approximate positions keyed by site origin and protection level. **Reset cache** clears the approximate positions. The extension does not save raw device coordinates from site requests or map previews.

## Network activity

- Opening a map loads resources from OpenFreeMap. Tile requests reveal the area in view. This can include your actual area if you choose **My location** or **Show my location** in a preview. The editor requests your device position only when you use one of those buttons.
- Submitting an address search sends the query to Photon by komoot. Both services see the IP address used for the request. You can enter fixed coordinates manually with the map closed and skip search. Time zone suggestions are calculated locally.
- A configured proxy handles matching requests across the Chrome profile. Third-party requests follow their own destination rules. The proxy operator can see destinations and unencrypted traffic. **An HTTP proxy can expose credentials in transit.** Prefer HTTPS. Routing depends on Chrome retaining the extension's proxy settings and does not cover other applications.

## Chrome permissions

| Permission | Purpose |
| --- | --- |
| `storage` | Keep settings, encrypted credentials and session data locally. |
| `http://*/*`, `https://*/*` | Apply rules to supported sites and frames from the start of page loading. |
| `scripting` | Register location and regional overrides for matching pages and read the current page's regional settings on demand. |
| `declarativeNetRequestWithHostAccess` | Set the `Accept-Language` request header for matching destinations. |
| `geolocation` | Show your device location in an editor preview on request. |
| `proxy` | Manage Chrome's proxy settings when routes are active. |
| `webRequest` (optional) | Detect proxy connection failures and recovery when you configure a proxy. |
| `webRequestAuthProvider` (optional) | Answer authentication challenges for a matching configured proxy using saved credentials. |

## Removing data

You can edit or remove site rules, delete custom profiles and clear proxy credentials in settings. Changing the proxy endpoint discards the previous endpoint's saved credentials. If settings become unreadable, confirming a reset removes saved profiles, rules and credentials and restores Real. Previously authorized sites can then receive your device location.
