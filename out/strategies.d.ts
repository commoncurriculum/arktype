import type { Optimization } from "arktype/internal/standalone.ts";
import type { Span } from "oxc-parser";
import type { SourceModule } from "./module.ts";
/** how a build writes a validator: the options that can differ between two of one build */
export interface Strategy {
    /** "size" writes the validator smaller and slower */
    optimize?: Optimization | undefined;
}
export interface StrategyOptions {
    /** strategies by name, beside "fastest" and "smallest" */
    strategies?: Record<string, Strategy> | undefined;
    /** the strategy each module, glob or `module#declaration` is written with */
    schemas?: Record<string, string> | undefined;
}
export declare const builtinStrategies: {
    readonly fastest: {
        readonly optimize: "speed";
    };
    readonly smallest: {
        readonly optimize: "size";
    };
};
export type BuiltinStrategy = keyof typeof builtinStrategies;
export declare const strategyMarker = "@ark-strategy";
/**
 * what names the shared modules of validators a build optimizes unlike its
 * own, or "" for a module of the build's own: e.g. "size" for
 * `~arktype/size/intersection1a2b3c`
 */
export declare const strategyOfSpecifier: (specifier: string) => string;
export interface SchemaKey {
    key: string;
    pattern: string;
    declaration: string | undefined;
    strategy: string;
    isGlob: boolean;
    matches: (path: string) => boolean;
    specificity: number;
}
/** the strategy a definition is written with, and what chose it */
export interface ResolvedStrategy {
    name: string | undefined;
    optimize: Optimization;
    by: string | undefined;
    isOwn: boolean;
}
export interface KeyConflict {
    keys: [SchemaKey, SchemaKey];
    declaration: string | undefined;
}
export interface NamedDeclaration extends Span {
    names: string[];
}
/** keys as the build compares them, so one set in ark.json and again in a call is one key */
export declare const normalizedSchemas: (schemas: Record<string, string>, dir: string | undefined, cwd: string) => Record<string, string>;
/** fails where an option names a strategy that isn't one, or a key names nothing */
export declare const checkStrategyOptions: ({ strategies, schemas }: StrategyOptions) => void;
export declare const nearestTo: (name: string, candidates: Iterable<string>) => string | undefined;
export declare const writeUnknownStrategyMessage: (by: string, name: string, names: readonly string[]) => string;
export declare const writeBuiltinStrategyMessage: (name: BuiltinStrategy) => string;
export declare const writeMalformedKeyMessage: (key: string) => string;
export declare const writeUnmatchedKeyMessage: (key: string, cwd: string, nearest: string | undefined) => string;
export declare const writeUnnamedDeclarationMessage: (key: SchemaKey, nearest: string | undefined) => string;
export declare const unnamedDeclarationHint = "A key names a declaration at its module's top level, as \"src/money.ts#Money\" does `export const Money = type(...)`, by its own name or the one it's exported under.";
export declare const writeKeyConflictMessage: ({ keys: [l, r], declaration }: KeyConflict, path: string) => string;
export declare const keyConflictHint = "A key naming a declaration chooses over one naming its module, a path over a glob, and of two globs the one with more of the path before its first wildcard. Name the module in a key of its own, or write more of its path in one of them.";
export declare const writeIslandStrategyMessage: (by: string) => string;
export declare const islandStrategyHint = "Remove one of them: a strategy is how the build writes a validator, and an island's Type is created by arktype as the program runs.";
export declare const strayStrategyMarkerMessage = "`// @ark-strategy` marks no definition";
export declare const strategyMarkerHint = "Write `// @ark-strategy <name>` on the line before a statement holding a definition, as before `export const Money = type(...)`.";
export declare const markedStrategyOf: (comment: string) => string | undefined;
export declare const writeDefinitionlessKeyMessage: (key: string, files: readonly string[]) => string;
/** a build's strategies, and which each of its definitions is written with */
export declare class SchemaStrategies {
    readonly keys: SchemaKey[];
    private strategies;
    private cwd;
    private byPath;
    readonly defaultOptimize: Optimization;
    constructor({ strategies, schemas }: StrategyOptions, defaultOptimize: Optimization, cwd: string | undefined);
    get names(): string[];
    has(name: string): boolean;
    get default(): ResolvedStrategy;
    private resolved;
    private pathOf;
    /** each key matching a module, the most specific first */
    keysOf(id: string): SchemaKey[];
    /**
     * what chooses for a definition in a declaration of those names, or in
     * none: the key naming the declaration, else its marker, else the key
     * naming the module
     */
    strategyOf(id: string, declared: readonly string[], marked: string | undefined): ResolvedStrategy | KeyConflict;
    private chosenAmong;
    /**
     * fails where a key matches no file, as a mistyped one would otherwise
     * choose for nothing
     */
    checkFiles(): void;
    /**
     * each key that chooses for nothing among the files a check read: one
     * matching no file but those, none of which a key naming it found a
     * definition in
     */
    definitionlessIn(checked: ReadonlySet<string>, choosing: ReadonlySet<string>): string[];
}
export declare const isKeyConflict: (resolved: ResolvedStrategy | KeyConflict) => resolved is KeyConflict;
export declare const writeStrategyLabel: ({ name, optimize, by }: ResolvedStrategy, written: Optimization) => string;
/** each declaration at a module's top level a key can name */
export declare const declarationsOf: (module: SourceModule) => NamedDeclaration[];
