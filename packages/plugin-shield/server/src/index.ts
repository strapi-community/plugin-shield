import { bootstrap } from './bootstrap';
import { register } from './register';
import { getRuntime, stopRuntime } from './runtime';

export default {
  register,
  bootstrap,
  destroy: stopRuntime,
  /** Lets this repository's tests reach the running state. Not a public interface. */
  services: { runtime: () => ({ get: getRuntime }) },
};
