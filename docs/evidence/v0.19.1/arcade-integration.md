# Arcade integration verification — v0.19.1

Reconciled the arcade branch (107fcc4b) with main (fcf026e1), retaining Spatial Hive v0.18.0 and Public Works v0.19.0. Changed the arcade release to v0.19.1 so the displayed release and service version advance rather than roll back. Live config is byte-identical to main; ARCADE remains opt-in.

- Node v24.24.0: combined targeted arcade, Hive Venues and Public Works tests: **53 passed, 0 failed**.
- Full regression, `node --test --test-concurrency=2 test/*.test.js`: **436 passed, 1 failed** (437 total). The unchanged v0.7.0 direct-network rate-limit test fails before reaching app code because `os.networkInterfaces()` returns `uv_interface_addresses` system error 1 in this execution environment. No assertion or skip was added to that test.
- Asset validation: 11 assets, 3 LODs each, 833.3 KB, 7,582 triangles.
- Added checks for combined feature flags, Hive conversation anchor, Public Works and Arcade Places, and safe launch where noopener returns no handle. Changed Public Works release assertion to check its historical release, instead of requiring it forever to be the latest.
- Browser and real-device testing on the reconciled tree is not performed here (Chromium executable unavailable). Original arcade-branch browser evidence remains under v0.18.0; it does not certify this integrated tree.
- The external tab is requested with noopener/noreferrer, and the UI no longer claims confirmed navigation or falsely categorizes a missing handle as a blocked popup.

No runtime config, credentials, service restart, or live deployment.
