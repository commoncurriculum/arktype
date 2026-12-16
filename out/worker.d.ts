import type { PrecompileRequest, PrecompilerWorkerData } from "./driver.ts";
export declare const isPrecompilerWorker: boolean;
export declare const writeStoppedMessage: (stopped: string, fails: "throws" | "exits") => string;
export declare const precompilerHeapLimitMb: () => number;
export declare const writeOutOfMemoryMessage: (limitMb: number) => string;
declare const outOfMemoryCode = "ERR_WORKER_OUT_OF_MEMORY";
export declare const isOutOfMemory: (e: unknown) => e is OutOfMemoryError;
export interface OutOfMemoryError extends Error {
    code: typeof outOfMemoryCode;
    limitMb: number;
}
export declare const createSyncPrecompiler: (data: Omit<PrecompilerWorkerData, "port" | "answered" | "lifeline">) => ((...request: PrecompileRequest) => unknown);
export type BundlerResolve = (specifier: string, importer: string) => Promise<string | undefined>;
export declare const createAsyncPrecompiler: (data: Omit<PrecompilerWorkerData, "port" | "answered" | "lifeline" | "resolver" | "resolved">) => ((request: PrecompileRequest, resolve?: BundlerResolve) => Promise<unknown>);
export {};
