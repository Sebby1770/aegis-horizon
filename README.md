# Aegis Horizon

Aegis Horizon is a local-first cyber resilience studio for defensive tabletop exercises. Choose a mission, change its operating pressures, and see what happens to its crown jewel, continuity forecast, and recovery plan. The eleven missions span hospitals, ports, treasury, research, civic sensors, water, orbital logistics, rail, power, aviation, and manufacturing.

[Open the studio on GitHub Pages](https://sebby1770.github.io/aegis-horizon/)

![Hospital mission with its trust map, safeguard controls, and decision summary](assets/studio-preview.png)

## Run locally

From the repository root, run `npm start` and open [the local studio](http://127.0.0.1:4173). The start command uses Python 3 and serves the studio on the loopback interface. The app ships as static HTML, CSS, and JavaScript with zero runtime npm dependencies. No install step is required to use it.

## Try a hospital rehearsal

1. Start with **Care Mesh**. The map shows how the clinical agent, ward devices, identity service, and offline pack connect to the patient continuity ledger. Open **Map details** to read the asset and trust-path summary.
2. In **Mission controls → Snapshots**, capture a baseline. Open **System twin → Plan**, enable **Signed system evidence**, and turn off **Privacy review boundary**. With the default settings, integrity rises from 71 to 79 while continuity falls from 91 to 84. The preview lets you see that trade-off before you choose **Apply to twin** or **Discard**.
3. Apply the plan and capture a second snapshot. **Snapshots → Compare** shows the change in each score alongside the safeguards you switched.
4. Under **Mission briefing**, step through the tabletop timeline. Open **Policy packet** to print the board report or download the policies, techniques, timeline, and evidence.

On narrow screens, expand **Mission controls** to change the sector, lens, horizon, pressures, or safeguards.

## Read the model

| View | What to look for |
| --- | --- |
| System twin | The crown jewel, its neighboring assets, and the path to recovery. **Heat** colors nodes by their catalog weight. **Sweep** varies agent authority while holding other settings constant. **Compare** scores two missions under the same conditions. |
| Decision summary | Integrity, continuity, decision load, and safeguard coverage under the current settings. The sliders represent agent authority, supplier coupling, and data gravity. |
| Posture analysis | Scores across the 30-, 90-, and 180-day horizons and the six NIST CSF 2.0 functions. The resilience index weights Protect and Recover more heavily. |
| Continuity faults | Assets without a path to the crown, single points of failure, bridge edges, and recovery-lane distances. Reachability treats the mission graph as undirected. Redundancy reaches 100 when all assets can reach the crown and no bridge edge can strand one. |
| Mission briefing | A five-beat continuity playbook, timed rehearsal actions, defensive policies with technique mappings, signals, and evidence to collect. |

Scores are deterministic outputs of the included scenario models. Teams can use them to compare assumptions during an exercise. The studio uses the local mission catalog for every calculation.

## Save, restore, and share

- **Save** writes the current twin under the profile name. **Save As** lets you name another profile. **Load** restores its mission, lens, horizon, pressures, and safeguards.
- **Snapshot** records the scores and inputs at a point in time. The workspace holds up to 40 snapshots. Capturing a new one at capacity replaces the oldest entry in the list.
- **Export** in Local Profile downloads a JSON backup containing all named profiles, the active name, current settings, and snapshots. **Import** restores the current twin and merges the backup. If a name already belongs to different settings, the imported profile receives a numbered suffix. Re-importing the same backup reuses matching profiles and snapshot IDs. Existing snapshots have priority when the list is full.
- Older single-profile saves, separate snapshot stores, and v1 portfolio files are supported. A portfolio import writes profiles and snapshots together.
- **Share link** encodes a single scenario in the URL fragment, which stays in the browser during an HTTP request. Anyone with the link can read the settings it contains.

## Export and verify a policy packet

Open **Policy packet** and choose a format. JSON contains the modeled posture, controls, CSF scores, playbook, policies, and evidence. CSV groups policies, techniques, timeline, and evidence into two columns. Markdown and **Print** produce a human-readable briefing.

**Sign** downloads JSON with a local ECDSA P-256 device signature. **Verify** checks a downloaded packet in the browser, including JSON from earlier releases. A digest match checks the payload against the SHA-256 value in the file. A valid signature also binds the payload to the included public key. Establishing who controls that key requires an independent trust decision. The verifier reads the file locally.

WebCrypto is available on HTTPS and localhost in supported browsers. Without it, plain JSON export still works and records the digest as unavailable.

## Keyboard

| Key | Action |
| --- | --- |
| `/` | Find a sector |
| `R` / `N` / `0` | Start, advance, or reset the rehearsal |
| `[` / `]` | Previous or next beat |
| `S` | Sign and download the JSON packet |
| `?` / `Esc` | Open keyboard help or close a dialog |

## Validate

Run `npm test` for the install-free Node tests and catalog validation. The suite covers scoring, graph analysis, scenario links, saved data, dialog focus, and packet signing and verification.

For the browser regression suite, run the following from the repository root.

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

## Project layout

- `index.html` and `src/styles.css` define the responsive studio.
- `src/data.js`, `src/score.js`, and `src/techniques.js` hold the missions, scoring model, graph analysis, and defensive technique catalog.
- `src/app.js` connects the controls, canvas, reports, and file operations. `src/portfolio.js`, `src/sanitize.js`, `src/share.js`, `src/focus.js`, and `src/sign.js` handle saved workspaces, data validation, links, keyboard focus, and cryptography.
- `tools/` contains the Node tests and static validation. Release history is in [the changelog](CHANGELOG.md).

For GitHub Pages, publish the repository root from the `main` branch. The included `.nojekyll` file supports serving the application directly.

## Security

Aegis Horizon is for education, planning, tabletop exercises, and defensive resilience work. See [the security policy](SECURITY.md) for supported versions and reporting.
