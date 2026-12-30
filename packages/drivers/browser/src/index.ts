export const BROWSER_DRIVER_VERSION = "0.1.0";

export {
  BrowserDriver,
  createBrowserDriver,
  type BrowserDriverConfig,
} from "./driver.js";

export {
  PlaywrightBackend,
  type PlaywrightBackendOptions,
  type PlaywrightModuleLike,
  type PlaywrightBrowserLike,
  type PlaywrightContextLike,
  type PlaywrightPageLike,
  type PlaywrightLocatorLike,
} from "./playwright-backend.js";

export {
  MockBrowserBackend,
  type MockBrowserBackendOptions,
  type MockDomNode,
  type MockPage,
  type MockBrowserAction,
} from "./mock-backend.js";

export {
  detectSensitiveAction,
  formatSnapshotElement,
  formatSnapshotText,
  isPasswordField,
  isHiddenStyleString,
  type BrowserBackend,
  type SnapshotElement,
  type PageSnapshot,
  type NavigateOptions,
  type SnapshotOptions,
  type TypeOptions,
  type ExtractTextOptions,
  type SensitiveActionCheck,
} from "./types.js";
