import type { IssueFeatures, ValidatorMember } from "arktype/internal/standalone.ts";
export type ImportKind = "import-statement" | "dynamic-import" | "require-call";
export type ScanResolution = string | null | undefined;
export interface ScanHost<resolution = Promise<ScanResolution>> {
    resolve: (specifier: string, importer: string, kind: ImportKind) => resolution;
    readFile?: (id: string) => string | undefined;
    load?: (id: string) => Promise<string | undefined>;
    isTransformed: (id: string) => boolean;
    idOf: (id: string) => string;
    cwd: string;
}
export interface ScanEntry {
    id: string;
    source?: string;
}
export declare const scanProgram: (key: string, entries: ScanEntry[], host: ScanHost) => Promise<ScannedProgram | string>;
export declare const scanProgramSync: (key: string, entries: ScanEntry[], host: Omit<ScanHost<ScanResolution>, "load">) => ScannedProgram | string;
export interface BuiltModule {
    id: string | undefined;
    source: string | null | undefined;
    transformed: boolean;
    mappings: string | undefined;
    imports: BuiltImport[];
    built?: string | undefined;
}
export interface BuiltImport {
    specifier: string | undefined;
    named?: string | undefined;
    isDynamic: boolean;
    target: BuiltModule;
}
export declare const programAsBuilt: (key: string, entries: readonly BuiltModule[], host: Pick<ScanHost, "isTransformed" | "cwd">) => ScannedProgram | string;
export declare const unreadDefineOf: (defines: Record<string, unknown> | undefined) => string | undefined;
export declare const unreadBuiltOf: ({ modules }: ScannedProgram, entries: readonly BuiltModule[], host: Pick<ScanHost, "isTransformed">) => string | undefined;
export declare const isInertMetaProperty: (name: unknown) => boolean;
export declare const runtimeSpecifier: RegExp;
export declare const isAsset: (id: string) => boolean;
type Import = [specifier: string, kind: ImportKind, offset: number];
interface UnnamedImport {
    offset: number;
    reason: string;
}
export declare const importsOf: (id: string, source: string) => {
    imports: Import[];
    unnamed: UnnamedImport | undefined;
};
export interface Imports {
    entries: (string | undefined)[];
    modules: (string | undefined)[];
    edges: [importer: string | undefined, target: string][];
}
export type LoadedSources = Map<string, string | null>;
export declare const addLoaded: (loaded: LoadedSources, id: string, source: string) => void;
export declare const unseenProblemOf: (scanned: ScannedProgram, imports: Imports, loaded: LoadedSources, holders: ReadonlySet<string>, cwd: string) => string | undefined;
export declare const writeUnprunedMessage: (reason: string, fix?: string) => string;
export declare const writeKeptMembersMessage: (reason: string, kept: readonly string[]) => string;
export declare const writeLostMessage: (lost: readonly string[]) => string;
export declare const writeLargerMessage: (times: number) => string;
export declare const writeChoseSizeMessage: (times: number) => string;
export declare const unfoldedCallProblemOf: (foldedHelpersById: ReadonlyMap<string, string[]>, imports: Imports, isTransformed: (id: string) => boolean, cwd: string) => string | undefined;
export declare const writeUntransformedHelperMessage: (importer: string, exporter: string, helper: string) => string;
export declare const writeEntryHelperMessage: (entry: string, helper: string) => string;
export declare const writeUnseenMessage: (reason: string, fix?: string) => string;
export declare const writeUnscannedFlatMessage: (path: string) => string;
export declare const writeUnscannedCellsMessage: (path: string) => string;
export declare const unseenFlatMessage = "A production build declares the units its validators read in one function, as it found reading the bundle's modules first, but the bundle it built reads a validator it found no read of, as another plugin wrote or rewrote a module after it read it, and that validator would read copies of them. List precompile.vite() right after your framework's plugin and ahead of react(), a Babel plugin or another that rewrites modules, or set prune: false to build each unit as a module of its own.";
export interface ScannedProgram {
    key: string;
    entries: string[];
    modules: Record<string, ScannedModule>;
    targets: Record<string, Record<string, string>>;
    arkImports: Record<string, string[]>;
    dynamicImports: string[];
    exposed: string[];
    exposesLoaded?: boolean;
    isOneChunk?: boolean;
    runsOnce?: boolean;
    builtApart?: string[];
}
export interface ScannedModule {
    source: string;
    transformed: boolean;
    mappings?: string | undefined;
    built?: string | undefined;
}
export interface ScannedUsage {
    dropped: ValidatorMember[];
    linked: boolean;
    replaced: string[];
    written: boolean;
    holders: string[];
    verifies: boolean;
    unpruned?: string | undefined;
    lost?: string | undefined;
    timesArktype?: number | undefined;
    larger?: string | undefined;
    baked?: string[];
    issues?: IssueFeatures | undefined;
}
export {};
