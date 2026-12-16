import type { StandaloneModules } from "arktype/internal/standalone.ts";
/** about the length a minifier leaves of modules and the runtime they read */
export declare const minifiedSizeOf: ({ code, modules }: Pick<StandaloneModules, "code" | "modules">) => number;
export type ProgramSizes = {
    min: number;
    gzip: number;
};
/**
 * about the length a minifier leaves of a program: its code, and what that
 * reaches of its modules and the runtime, each declaration once, as a bundler
 * drops what nothing reads, like the Apply of a validator read only for
 * allows. And about what gzip leaves of that, which is what a browser
 * downloads: of one text where the program is one chunk, or where its sites
 * load apart, of each site with what it alone reaches, and of what more
 * than one share, as a bundler splits them into chunks each gzipped alone.
 * Compiled code gzips small for repeating itself, which it does only within
 * a chunk: gzipped as one text, a page's compiled code is counted as
 * repeating every other page's
 */
export declare const programSizesOf: (written: WrittenModules, loadsApart?: boolean) => ProgramSizes;
/**
 * about how many times the length of arktype a minifier leaves of a program's
 * validators and the runtime they read: more than once, and the program is
 * larger precompiled than creating its Types as it runs. A module one
 * function replaced, declaring its unit there, is still written, and isn't counted
 */
export declare const validatorsToArktypeOf: (written: WrittenModules, replaced: ReadonlySet<string>) => number;
interface WrittenModule extends Pick<StandaloneModules, "code" | "modules"> {
    chosen?: readonly string[] | undefined;
}
type WrittenModules = Record<string, WrittenModule>;
/**
 * about the length a minifier leaves of the declarations a module's exports
 * reach through its imports, private helpers too, each counted once
 */
export declare const reachedLengthOf: (file: string | undefined, names: Iterable<string>) => number;
export interface RuntimeReaches {
    lengths: number[];
    reached: Record<string, number[]>;
}
/** what minifiedSizeOf counts of the runtime, for code that can't read it */
export declare const runtimeReachesOf: (names: Iterable<string>) => RuntimeReaches;
/**
 * the names of the declarations a module's exports reach that read themselves
 * through another. A minifier that counts references, as Next.js 16.0's does
 * through a chunk holding a direct eval, drops none of them once nothing else
 * reads one, nor anything they reach
 */
export declare const reachedCyclesOf: (file: string | undefined, names: Iterable<string>) => string[];
/** those of the runtime */
export declare const runtimeCyclesOf: (names: Iterable<string>) => string[];
export {};
