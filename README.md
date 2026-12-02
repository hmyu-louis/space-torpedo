# Space Torpedo

**[Play in your browser](https://purple-beach-0981f6900.3.azurestaticapps.net/)** · Desktop · Single-player

Pilot a six-degree-of-freedom torpedo or Green Interceptor, or command a Battleship. Ambush warships among drifting wrecks and sink them before they escape. Damage carries over between launches, so you can return with a different loadout.

**Dogfight** supports 1v1 through 4v4 in the drifting wreck field. Pilot Green 1 with AI teammates or watch both AI wings and press **T** to follow the next Green interceptor.

[Ship specifications](docs/ship-specs.md) · [Weapon specifications](docs/weapon-specs.md) · [Kestrel interceptor AI](docs/interceptor-ai.md)

![A torpedo fires a green beam at a Frigate in chase view](docs/screenshots/torpedo-chase.jpg)

*Shield Break · Torpedo chase view*

## Controls

| Keys | Action |
| --- | --- |
| W/S · A/D · Q/E | Pitch · yaw · roll |
| Arrow keys | Thrust sideways or vertically |
| Shift · R · B | Boost · reverse thrust · brake |
| X | Toggle collision assist in the Green Interceptor |
| Space | Fire or trigger the equipped torpedo loadout, fire the interceptor pulse, or fire the Battleship bow beam |
| Mouse · F · Tab | Aim Battleship guns · fire a heavy volley · switch bridges |
| C · Z · Y · Esc | Switch camera · zoom · cycle fleet targets · pause |

## Run locally

Use a desktop browser with WebGL 2 and Node.js 22.12 or newer. On Windows, double-click `Play Space Torpedo.cmd`, or run:

```sh
npm ci
npm run dev
```

Open the URL Vite prints. Run `npm run build` to generate the static site in `dist/`.

![The player Battleship fires its bow beam at an enemy fleet, seen from the upper bridge](docs/screenshots/battleship-bridge.jpg)

*Battle Line · Battleship upper bridge*
