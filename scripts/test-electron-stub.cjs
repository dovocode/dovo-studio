// Unit tests run under Node rather than Electron. Aliasing `electron` to this
// stub keeps unmocked transitive imports from evaluating `node_modules/electron/index.js`,
// which tries to download the Electron binary over the network when `dist/` is absent.
// Tests that exercise Electron APIs override this module with `vi.mock('electron', ...)`.
module.exports = {}
