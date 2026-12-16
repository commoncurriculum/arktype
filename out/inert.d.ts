import type { SourceModule } from "./module.ts";
/**
 * each module a module imports or exports a value from, if loading it runs
 * only declarations of functions and of values its own text fixes; undefined
 * if it may run anything else, as a call would
 */
export declare const inertImportsOf: (module: SourceModule) => string[] | undefined;
