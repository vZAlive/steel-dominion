# Steel Dominion

A browser tank combat game: practice mode plus peer-to-peer battles for up to four players.

## Run it locally

No build step and no install. From this folder:

    python3 -m http.server 8000

Then open http://localhost:8000. Opening `index.html` directly from disk will not work, because browsers block JavaScript modules there. You need a browser with WebGL2.

## Play with friends

1. Put the folder on any static host (below) and share the address.
2. One player picks **Play Multiplayer → Create Room** and sends the 6-character Room ID. `?room=ID` on the address pre-fills it.
3. Others enter the ID and press **Join Room**.
4. Everyone presses **Ready**, then the host presses **Start Match**.

Signalling uses the free public PeerJS service, so players need internet access. Game traffic goes directly between browsers over WebRTC.

**If someone cannot connect:** some mobile and office networks block direct connections. You then need a TURN relay, which this project does not include. Add yours in `index.html`, before `game.js`:

    <script>window.STEEL_ICE_SERVERS=[{urls:'turn:your.server:3478',username:'u',credential:'p'}]</script>

**Your own signalling server:** run `npx peer --port 9000` and open the game with `?peer=host:9000`. An HTTPS page needs that server behind HTTPS too.

## Deploy

Upload the whole folder as a static site (Netlify, GitHub Pages, Cloudflare Pages, Render static site). No build command; the publish directory is this folder.

## Controls

W/S drive, A/D steer, mouse aim, left click fire, right click gunner sight, wheel zoom, V change view, R reload, Space brake, Shift boost, Esc menu. Touch devices get two sticks and buttons.

## How multiplayer is refereed

Each player's browser controls its own tank movement. The host's browser decides room membership, spawns, hits and health, rewinding up to 0.5 s to allow for lag. This is not cheat-proof: a modified host or client can lie. If the host leaves, the match ends. A dropped guest's slot is held for 20 seconds.

## Files

| File | Purpose |
|---|---|
| index.html, styles.css | Page and interface |
| game.js | Loop, rendering, combat rules |
| multiplayer.js | Rooms and synchronisation |
| physics.js | Rapier world and track/suspension model |
| tank.js | Tank and driver-compartment models |
| weapons.js, effects.js, audio.js | Shells, particles, sound |
| environment.js | Battlefield, sky, lighting |
| camera.js, ui.js, settings.js | Views, menus and HUD, saved options |
| assets.js | Texture generator |
| practice.js | Ten practice activities |

## Asset manifest

There are no downloaded models, textures or sound files. The code generates all of them when the game runs, so there is no `.glb` or audio folder.

| Third-party library | Version | Licence | Local path |
|---|---|---|---|
| Three.js | 0.180.0 | MIT | vendor/three/ |
| Rapier (rapier3d-compat) | 0.21.0 | Apache-2.0 | vendor/rapier.mjs |
| PeerJS | 1.5.5 | MIT | vendor/peerjs.min.js |

Fonts come from the player's system.

## Where this differs from the brief

- **Art:** tanks, scenery, textures and sounds are procedural. They are detailed, but not the work of a 3D artist, and not photorealistic.
- **Not implemented:** GLB/Draco/Meshopt/KTX2 assets, WebGPU, ray tracing, screen-space reflections, motion blur, displacement or parallax mapping, separate contact shadows, volumetric lighting, key rebinding.
- **Simpler than asked:** fog is distance fog; level of detail only hides small parts on distant tanks and culls scenery by distance; damaged tanks change appearance only when destroyed; sound uses Web Audio (not Howler) with no separate suspension sound; "control layout" mirrors the touch controls; the loading screen has no tank artwork.
- **Practice:** the obstacle courses use marker cones.

## Testing

Done in headless Chrome with software graphics:

- Loading, menu, driving, braking, turning, slope climbing, wall collision.
- Third-person, driver and gunner views; a target hit; all ten practice activities open; course paths and targets are unobstructed.
- Simulated touch: drive stick, fire and camera button together.
- Four clients over real WebRTC with a local signalling server: movement, damage, kill, respawn, fifth player refused, disconnect, mid-match join, host leaving and host vanishing.

**Not tested:** real graphics hardware or frame rate, a real phone, portrait layout, engine boost, the public PeerJS service, play across the internet, how the audio sounds, and playing every practice activity to completion.
