# All-venues rendering hotfix (v0.19.2)

The all-enabled client exposed two independent defects:

* Public Works emitted `[x,y,z]` triples into `CinematicRenderer.extraLamps`,
  which expects finite position, power, and a Three.js Color. It now derives
  descriptors from the same budgeted, visible ceremony lights as Classic.
  Scenic corner lamps continue to use World.lamps. The renderer skips invalid
  descriptors without consuming a slot or poisoning shader uniforms.
* The creek's ribbon fragment shader assigned a vec3 tint to a float.
  Foam coverage now stays scalar and the lighting tint is applied to its RGB
  contribution separately.
* Football geometry is already non-indexed in the vendored Three.js version.
* The trailhead fell through to the GitHub issue kiosk. It opens a local trail
  guide now; only the Rivet Works attraction can open the issue kiosk, and
  unknown attraction kinds restore input without opening a panel.

The client config is unchanged. No service changes, real provider calls, or
deployment steps are needed beyond normal static publishing if this is merged.

## Regression commands

```sh
cd server
node --test test/v100-cinematic-recovery.test.js
npm test
cd ..
node scripts/validate-assets.mjs
python3 scripts/check-trail-shaders.py js/whispering-trail.js
```

The optional Python check requires Linux Mesa EGL/GLES and Python ctypes; it
compiles and links the actual pool, ribbon and waterfall shader strings under
GLES 3, with declarations analogous to Three.js's WebGL2 shader prelude. It is
not a full browser renderer test. Before the fix the ribbon failed with the
same vec3-to-float compiler error as the live report; after the fix all three
compile/link. The Node regression reproduced the same Color.copy exception
and geometry warning on the original code, then passed after the patch.

A Playwright Chromium run was attempted, but the environment's browser binary
was missing. Browser rendering, actual phone/GPU performance and live Discord
sign-in therefore remain unverified. After merging, try Classic and Cinematic
at the creek and the construction site, with night/day and Low/High presets.
