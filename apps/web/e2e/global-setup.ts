import { mkdirSync } from 'node:fs';
import { SCREENSHOT_DIR } from './helpers';

/** The demo seed gives every demo account its access and credits, so only the screenshot folder has to exist. */
export default function globalSetup() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
}
