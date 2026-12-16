// MUST be the first import of main.tsx. web3.js reads `Buffer` when it loads, so anything
// imported above this file that pulls web3.js in will crash the page with "Buffer is not defined".
import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;
