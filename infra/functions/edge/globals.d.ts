// The Edge Functions are typed for Deno, where TextDecoder is also a global
// type; @types/node only declares the value. Same class (WHATWG encoding).
import type { TextDecoder as NodeTextDecoder } from 'node:util';

declare global {
  type TextDecoder = NodeTextDecoder;
}
